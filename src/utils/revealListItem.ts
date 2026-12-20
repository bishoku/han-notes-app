// Only move this list. Element.scrollIntoView can also pan outer application panes.
export function revealListItem(list: HTMLElement, item: HTMLElement) {
  const top = list.getBoundingClientRect().top + list.clientTop;
  const bottom = top + list.clientHeight;
  const bounds = item.getBoundingClientRect();
  if (bounds.top < top) list.scrollTop += bounds.top - top;
  else if (bounds.bottom > bottom) list.scrollTop += bounds.bottom - bottom;
}
