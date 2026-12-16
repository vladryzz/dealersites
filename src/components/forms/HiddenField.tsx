/**
 * Programs fill it in; see bot-check.ts. It isn't displayed, so people can't see it or get to it with the
 * Tab key or a screen reader, and browsers and password managers leave such a field alone.
 */
export function HiddenField() {
  return (
    <div hidden>
      <label htmlFor="website">Leave this empty</label>
      <input
        id="website"
        name="website"
        type="text"
        tabIndex={-1}
        autoComplete="off"
        data-1p-ignore
        data-bwignore
        data-form-type="other"
        data-lpignore="true"
      />
    </div>
  );
}
