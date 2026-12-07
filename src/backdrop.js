// A click on the backdrop (outside the panel) only closes the dialog, even over the logo.
export function closeOnBackdropClick(event, close) {
  if (event.target !== event.currentTarget) return;
  const {left, right, top, bottom} = event.currentTarget.getBoundingClientRect();
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close();
}
