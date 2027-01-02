// The hidden trap field of a form. A person never sees it; a script that fills every field does.
// A phone's autofill fills it too (2027-01-01: a guest's pay button answered "Invalid request"),
// but without going into the field, so only a value given from inside the field counts.

/** The trap's value when it was typed into the field itself, "" when something filled it from outside. */
export const trapTyped = (field: HTMLInputElement) => (document.activeElement === field ? field.value : "");

/** A name no autofill knows, and the password managers' own "leave this alone" marks. */
export const TRAP_PROPS = {
  type: "text",
  name: "b_extra",
  tabIndex: -1,
  autoComplete: "off",
  "aria-hidden": true,
  "data-1p-ignore": true,
  "data-lpignore": "true",
  "data-bwignore": true,
  "data-form-type": "other",
} as const;
