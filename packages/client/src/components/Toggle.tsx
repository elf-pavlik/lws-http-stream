export function Toggle(props: {
  checked: boolean;
  label: string;
  onLabel: string;
  offLabel: string;
  title: string;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      class="context-toggle panel-context-toggle"
      classList={{ active: props.checked }}
      title={props.title}
      disabled={props.disabled}
      onClick={() => props.onToggle()}
    >
      <span class="context-toggle-label">{props.label}</span>
      <span class="toggle-switch" aria-hidden="true">
        <span class="toggle-knob" />
      </span>
      <span class="context-toggle-state">
        {props.checked ? props.onLabel : props.offLabel}
      </span>
    </button>
  );
}
