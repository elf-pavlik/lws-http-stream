use std::collections::HashMap;

use prost::Message as _;
use serde_json::Value as Json;

use crate::proto::{
    LogicalStreamType, PhysicalStreamType, RdfColumn, RdfColumnBatch, RdfDatatypeEntry,
    RdfDefaultGraph, RdfIri, RdfLiteral, RdfLookupEntryPacked, RdfNameEntry, RdfQuad,
    RdfStreamFrame, RdfStreamOptions, RdfStreamRow, RdfStreamType, RdfVersion,
    rdf_literal::LiteralKind, rdf_quad, rdf_stream_row::Row,
};

const LWS: &str = "https://www.w3.org/ns/lws#";
const AS: &str = "https://www.w3.org/ns/activitystreams#";
const RDF_TYPE: &str = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const XSD_DATE_TIME: &str = "http://www.w3.org/2001/XMLSchema#dateTime";

const MAX_NAME_TABLE_SIZE: u32 = 4_000;
const MAX_DATATYPE_TABLE_SIZE: u32 = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JellyVersion {
    V1_1,
    V1_2,
}

impl JellyVersion {
    pub fn parse(raw: Option<&str>) -> Option<Self> {
        match raw.unwrap_or("1.2") {
            "1.1" => Some(Self::V1_1),
            "1.2" => Some(Self::V1_2),
            _ => None,
        }
    }
}

enum JellyObject {
    Iri(String),
    Literal { lex: String, datatype: String },
}

struct PlainQuad {
    subject: String,
    predicate: String,
    object: JellyObject,
}

fn iri(subject: &str, predicate: &str, object: &str) -> PlainQuad {
    PlainQuad {
        subject: subject.to_string(),
        predicate: predicate.to_string(),
        object: JellyObject::Iri(object.to_string()),
    }
}

fn typed_literal(subject: &str, predicate: &str, lex: &str, datatype: &str) -> PlainQuad {
    PlainQuad {
        subject: subject.to_string(),
        predicate: predicate.to_string(),
        object: JellyObject::Literal {
            lex: lex.to_string(),
            datatype: datatype.to_string(),
        },
    }
}

fn required_str<'a>(value: &'a Json, field: &str) -> &'a str {
    value
        .get(field)
        .and_then(Json::as_str)
        .unwrap_or_else(|| panic!("Jelly notification is missing string field {field}"))
}

fn type_names<'a>(value: &'a Json, field: &str) -> Vec<&'a str> {
    value
        .get(field)
        .and_then(Json::as_array)
        .map(|items| items.iter().filter_map(Json::as_str).collect())
        .unwrap_or_default()
}

/// Reverse of the client's `quadsToNotification` reconstruction. Keep this in
/// sync with `packages/server/src/jelly.ts`.
fn notification_to_quads(notification: &Json) -> Vec<PlainQuad> {
    let id = required_str(notification, "id");
    let storage = required_str(notification, "storage");
    let mut quads = vec![
        iri(id, RDF_TYPE, &format!("{LWS}Notification")),
        iri(id, &format!("{LWS}storage"), storage),
    ];

    let activity_value = &notification["activity"];
    let activities: Vec<&Json> = match activity_value {
        Json::Array(items) => items.iter().collect(),
        other => vec![other],
    };

    for activity in activities {
        let activity_id = required_str(activity, "id");
        quads.push(iri(id, &format!("{LWS}activity"), activity_id));

        for type_name in type_names(activity, "type") {
            quads.push(iri(activity_id, RDF_TYPE, &format!("{AS}{type_name}")));
        }

        if let Some(actor) = activity.get("actor").and_then(Json::as_str) {
            quads.push(iri(activity_id, &format!("{AS}actor"), actor));
        }

        let object = &activity["object"];
        let object_id = required_str(object, "id");
        quads.push(iri(activity_id, &format!("{AS}object"), object_id));
        for type_name in type_names(object, "type") {
            quads.push(iri(object_id, RDF_TYPE, &format!("{LWS}{type_name}")));
        }

        if let Some(target) = activity.get("target").and_then(Json::as_str) {
            quads.push(iri(activity_id, &format!("{AS}target"), target));
        }
        if let Some(origin) = activity.get("origin").and_then(Json::as_str) {
            quads.push(iri(activity_id, &format!("{AS}origin"), origin));
        }

        let published = required_str(activity, "published");
        quads.push(typed_literal(
            activity_id,
            &format!("{AS}published"),
            published,
            XSD_DATE_TIME,
        ));
    }

    quads
}

enum PreparedObject {
    Iri(u32),
    Literal { lex: String, datatype: u32 },
}

struct PreparedQuad {
    subject: u32,
    predicate: u32,
    object: PreparedObject,
}

/// Jelly-RDF encoder supporting both protocol version 2 (Jelly-RDF 1.1 row
/// layout) and protocol version 3 (Jelly-RDF 1.2 column layout with explicit
/// RDF Message boundaries).
pub struct JellyNotificationEncoder {
    version: JellyVersion,
    row: Option<RowEncoder>,
    column: Option<ColumnEncoder>,
}

impl JellyNotificationEncoder {
    pub fn new(version: JellyVersion) -> Self {
        match version {
            JellyVersion::V1_1 => Self {
                version,
                row: Some(RowEncoder::new()),
                column: None,
            },
            JellyVersion::V1_2 => Self {
                version,
                row: None,
                column: Some(ColumnEncoder::new()),
            },
        }
    }

    pub fn add_notification(&mut self, notification: &Json) -> Vec<u8> {
        match self.version {
            JellyVersion::V1_1 => self
                .row
                .as_mut()
                .expect("Jelly 1.1 encoder must be initialized")
                .add_notification(notification),
            JellyVersion::V1_2 => self
                .column
                .as_mut()
                .expect("Jelly 1.2 encoder must be initialized")
                .add_notification(notification),
        }
    }
}

struct RowEncoder {
    names: HashMap<String, u32>,
    next_name_id: u32,
    datatypes: HashMap<String, u32>,
    next_datatype_id: u32,
    first_frame: bool,
}

impl RowEncoder {
    fn new() -> Self {
        Self {
            names: HashMap::new(),
            next_name_id: 1,
            datatypes: HashMap::new(),
            next_datatype_id: 1,
            first_frame: true,
        }
    }

    fn add_notification(&mut self, notification: &Json) -> Vec<u8> {
        let quads = notification_to_quads(notification);
        let mut lookup_rows = Vec::new();
        let mut prepared = Vec::with_capacity(quads.len());

        for quad in &quads {
            let subject = self.ensure_name(&quad.subject, &mut lookup_rows);
            let predicate = self.ensure_name(&quad.predicate, &mut lookup_rows);
            let object = match &quad.object {
                JellyObject::Iri(value) => {
                    PreparedObject::Iri(self.ensure_name(value, &mut lookup_rows))
                }
                JellyObject::Literal { lex, datatype } => PreparedObject::Literal {
                    lex: lex.clone(),
                    datatype: self.ensure_datatype(datatype, &mut lookup_rows),
                },
            };
            prepared.push(PreparedQuad {
                subject,
                predicate,
                object,
            });
        }

        let mut rows = Vec::new();
        if std::mem::take(&mut self.first_frame) {
            rows.push(RdfStreamRow {
                row: Some(Row::Options(row_stream_options())),
            });
        }
        rows.extend(lookup_rows);
        for quad in prepared {
            rows.push(RdfStreamRow {
                row: Some(Row::Quad(encode_quad(&quad))),
            });
        }

        let frame = RdfStreamFrame {
            rows,
            columns: None,
            metadata: Default::default(),
        };
        let mut bytes = Vec::new();
        frame
            .encode_length_delimited(&mut bytes)
            .expect("encode Jelly stream frame");
        bytes
    }

    fn ensure_name(&mut self, value: &str, rows: &mut Vec<RdfStreamRow>) -> u32 {
        if let Some(id) = self.names.get(value) {
            return *id;
        }

        let id = self.next_name_id;
        assert!(
            id <= MAX_NAME_TABLE_SIZE,
            "Jelly name lookup table exceeded its declared size"
        );
        self.next_name_id += 1;
        self.names.insert(value.to_string(), id);
        rows.push(RdfStreamRow {
            row: Some(Row::Name(RdfNameEntry {
                id,
                value: value.to_string(),
            })),
        });
        id
    }

    fn ensure_datatype(&mut self, value: &str, rows: &mut Vec<RdfStreamRow>) -> u32 {
        if let Some(id) = self.datatypes.get(value) {
            return *id;
        }

        let id = self.next_datatype_id;
        assert!(
            id <= MAX_DATATYPE_TABLE_SIZE,
            "Jelly datatype lookup table exceeded its declared size"
        );
        self.next_datatype_id += 1;
        self.datatypes.insert(value.to_string(), id);
        rows.push(RdfStreamRow {
            row: Some(Row::Datatype(RdfDatatypeEntry {
                id,
                value: value.to_string(),
            })),
        });
        id
    }
}

struct ColumnEncoder {
    names: HashMap<String, u32>,
    next_name_id: u32,
    datatypes: HashMap<String, u32>,
    next_datatype_id: u32,
    first_frame: bool,
}

impl ColumnEncoder {
    fn new() -> Self {
        Self {
            names: HashMap::new(),
            next_name_id: 1,
            datatypes: HashMap::new(),
            next_datatype_id: 1,
            first_frame: true,
        }
    }

    fn add_notification(&mut self, notification: &Json) -> Vec<u8> {
        let quads = notification_to_quads(notification);
        let mut new_names = Vec::new();
        let mut new_datatypes = Vec::new();

        let mut subject_ids = Vec::with_capacity(quads.len());
        let mut predicate_ids = Vec::with_capacity(quads.len());
        let mut object_kinds = Vec::with_capacity(quads.len());
        let mut object_name_ids = Vec::new();
        let mut object_lex_values = Vec::new();
        let mut object_literal_kinds = Vec::new();

        for quad in &quads {
            subject_ids.push(ensure_name(
                &mut self.names,
                &mut self.next_name_id,
                &quad.subject,
                &mut new_names,
            ));
            predicate_ids.push(ensure_name(
                &mut self.names,
                &mut self.next_name_id,
                &quad.predicate,
                &mut new_names,
            ));
            match &quad.object {
                JellyObject::Iri(value) => {
                    object_name_ids.push(ensure_name(
                        &mut self.names,
                        &mut self.next_name_id,
                        value,
                        &mut new_names,
                    ));
                    object_kinds.push(0u8);
                }
                JellyObject::Literal { lex, datatype } => {
                    let datatype_id = ensure_datatype(
                        &mut self.datatypes,
                        &mut self.next_datatype_id,
                        datatype,
                        &mut new_datatypes,
                    );
                    object_lex_values.push(lex.clone());
                    object_literal_kinds.push(datatype_id * 2 - 1);
                    object_kinds.push(1u8);
                }
            }
        }

        let row_count = quads.len() as u32;
        let objects = encode_object_column(
            &object_kinds,
            object_name_ids,
            object_lex_values,
            object_literal_kinds,
        );
        let batches = RdfColumnBatch {
            row_count,
            names: pack_lookup_entries(new_names),
            prefixes: Vec::new(),
            datatypes: pack_lookup_entries(new_datatypes),
            namespaces: Vec::new(),
            subjects: Some(encode_iri_column(subject_ids)),
            predicates: Some(encode_iri_column(predicate_ids)),
            objects: Some(objects),
            graphs: None,
            message_lengths: vec![row_count],
        };

        let mut rows = Vec::new();
        if std::mem::take(&mut self.first_frame) {
            rows.push(RdfStreamRow {
                row: Some(Row::Options(column_stream_options())),
            });
        }

        let frame = RdfStreamFrame {
            rows,
            columns: Some(batches),
            metadata: Default::default(),
        };
        let mut bytes = Vec::new();
        frame
            .encode_length_delimited(&mut bytes)
            .expect("encode Jelly stream frame");
        bytes
    }
}

fn ensure_name(
    names: &mut HashMap<String, u32>,
    next_id: &mut u32,
    value: &str,
    new_entries: &mut Vec<(u32, String)>,
) -> u32 {
    if let Some(id) = names.get(value) {
        return *id;
    }
    let id = *next_id;
    assert!(
        id <= MAX_NAME_TABLE_SIZE,
        "Jelly name lookup table exceeded its declared size"
    );
    *next_id += 1;
    names.insert(value.to_string(), id);
    new_entries.push((id, value.to_string()));
    id
}

fn ensure_datatype(
    datatypes: &mut HashMap<String, u32>,
    next_id: &mut u32,
    value: &str,
    new_entries: &mut Vec<(u32, String)>,
) -> u32 {
    if let Some(id) = datatypes.get(value) {
        return *id;
    }
    let id = *next_id;
    assert!(
        id <= MAX_DATATYPE_TABLE_SIZE,
        "Jelly datatype lookup table exceeded its declared size"
    );
    *next_id += 1;
    datatypes.insert(value.to_string(), id);
    new_entries.push((id, value.to_string()));
    id
}

fn pack_lookup_entries(entries: Vec<(u32, String)>) -> Vec<RdfLookupEntryPacked> {
    let mut packed: Vec<RdfLookupEntryPacked> = Vec::new();
    for (id, value) in entries {
        if let Some(last) = packed.last_mut() {
            if last.id + last.values.len() as u32 == id {
                last.values.push(value);
                continue;
            }
        }
        packed.push(RdfLookupEntryPacked {
            id,
            values: vec![value],
        });
    }
    packed
}

fn encode_iri_column(name_ids: Vec<u32>) -> RdfColumn {
    RdfColumn {
        kinds: Vec::new(),
        layouts: Vec::new(),
        name_ids,
        prefix_ids: Vec::new(),
        lex_values: Vec::new(),
        literal_kinds: Vec::new(),
        langtags: Vec::new(),
        langtag_directions: Vec::new(),
        bnodes: Vec::new(),
        triple_terms: Vec::new(),
    }
}

fn encode_object_column(
    kinds_per_cell: &[u8],
    name_ids: Vec<u32>,
    lex_values: Vec<String>,
    literal_kinds_per_literal: Vec<u32>,
) -> RdfColumn {
    let mixed = !name_ids.is_empty() && !lex_values.is_empty();
    let kinds = if mixed {
        let mut bytes = vec![0u8; kinds_per_cell.len().div_ceil(4)];
        for (index, kind) in kinds_per_cell.iter().enumerate() {
            bytes[index >> 2] |= kind << (2 * (index & 3));
        }
        bytes
    } else {
        Vec::new()
    };

    let literal_kinds = if literal_kinds_per_literal.is_empty()
        || literal_kinds_per_literal.iter().all(|value| *value == 0)
    {
        Vec::new()
    } else if literal_kinds_per_literal
        .iter()
        .all(|value| *value == literal_kinds_per_literal[0])
    {
        vec![literal_kinds_per_literal[0]]
    } else {
        literal_kinds_per_literal
    };

    RdfColumn {
        kinds,
        layouts: Vec::new(),
        name_ids,
        prefix_ids: Vec::new(),
        lex_values,
        literal_kinds,
        langtags: Vec::new(),
        langtag_directions: Vec::new(),
        bnodes: Vec::new(),
        triple_terms: Vec::new(),
    }
}

fn row_stream_options() -> RdfStreamOptions {
    RdfStreamOptions {
        stream_name: "lws-notifications".to_string(),
        physical_type: PhysicalStreamType::Quads as i32,
        generalized_statements: false,
        rdf_star: false,
        stream_type: 0,
        rdf_version: 0,
        max_name_table_size: MAX_NAME_TABLE_SIZE,
        max_prefix_table_size: 0,
        max_datatype_table_size: MAX_DATATYPE_TABLE_SIZE,
        logical_type: LogicalStreamType::FlatQuads as i32,
        version: 2,
    }
}

fn column_stream_options() -> RdfStreamOptions {
    RdfStreamOptions {
        stream_name: "lws-notifications".to_string(),
        physical_type: PhysicalStreamType::Quads as i32,
        generalized_statements: false,
        rdf_star: false,
        stream_type: RdfStreamType::Messages as i32,
        rdf_version: RdfVersion::RdfVersion12 as i32,
        max_name_table_size: MAX_NAME_TABLE_SIZE,
        max_prefix_table_size: 0,
        max_datatype_table_size: MAX_DATATYPE_TABLE_SIZE,
        logical_type: 0,
        version: 3,
    }
}

fn encode_quad(quad: &PreparedQuad) -> RdfQuad {
    RdfQuad {
        subject: Some(rdf_quad::Subject::SIri(RdfIri {
            prefix_id: 0,
            name_id: quad.subject,
        })),
        predicate: Some(rdf_quad::Predicate::PIri(RdfIri {
            prefix_id: 0,
            name_id: quad.predicate,
        })),
        object: Some(match &quad.object {
            PreparedObject::Iri(id) => rdf_quad::Object::OIri(RdfIri {
                prefix_id: 0,
                name_id: *id,
            }),
            PreparedObject::Literal { lex, datatype } => rdf_quad::Object::OLiteral(RdfLiteral {
                lex: lex.clone(),
                direction: 0,
                literal_kind: Some(LiteralKind::Datatype(*datatype)),
            }),
        }),
        graph: Some(rdf_quad::Graph::GDefaultGraph(RdfDefaultGraph {})),
    }
}
