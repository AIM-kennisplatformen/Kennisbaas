/**
 * The reason a form did nothing, stated under its field and linked to it with
 * aria-describedby (the field also sets aria-invalid while a message shows).
 * Kept mounted, empty, so the live region exists before the message arrives
 * and is announced when it does.
 */
export function FieldError({ id, message }) {
  return (
    <p id={id} role="status" className="text-xs text-rose-700 empty:hidden">
      {message || ''}
    </p>
  );
}
