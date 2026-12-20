// Width is measured after the navigator, so resizing or collapsing it never
// changes user preferences. A zero dock width means the panel floats.
const MIN_EDITOR = 360;

export function panelLayout(width: number, mobile: boolean, showDetails: boolean) {
  const details = Math.min(340, Math.max(250, Math.round(width * 0.3)));
  const dockedDetails = !mobile && showDetails && width >= MIN_EDITOR + details ? details : 0;
  return {
    dockedDetails,
    chatSpace: mobile ? 0 : Math.max(0, width - dockedDetails - MIN_EDITOR),
  };
}
