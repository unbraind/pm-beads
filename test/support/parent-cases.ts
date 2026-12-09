/** Minimal inputs with a missing parent and a two-record parent cycle. */
export const invalidParentRows = [
  [{ id: "a", title: "A", parent: "missing" }],
  [{ id: "a", title: "A", parent: "b" }, { id: "b", title: "B", parent: "a" }],
];
