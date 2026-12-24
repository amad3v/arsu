// Which of two dialogs is painted on top, as far as jsdom can tell: it has no
// layout. Imported only by *.test.tsx files.

/** The dialog's own backdrop and positioner. */
function layers(dialog: HTMLElement): { backdrop: Element; positioner: Element } {
  const positioner = dialog.closest('[data-part="positioner"]');
  const backdrop = positioner?.parentElement?.querySelector('[data-part="backdrop"]');
  if (positioner === null || backdrop == null) throw new Error('not a dialog with a backdrop');
  return { backdrop, positioner };
}

const zClass = (element: Element) => [...element.classList].find((name) => /^z-\d+$/.test(name));

/** Whether `top`'s backdrop covers `under`, and `top` its own backdrop: one z-index, in document order. */
export function dims(top: HTMLElement, under: HTMLElement): boolean {
  const stack = [layers(under).positioner, layers(top).backdrop, layers(top).positioner];
  return stack.every(
    (element, i) =>
      zClass(element) === zClass(stack[0]) &&
      (i === 0 ||
        (stack[i - 1].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0),
  );
}
