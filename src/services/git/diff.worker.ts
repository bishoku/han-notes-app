import { computeLineDiff } from './diffHelper';
self.onmessage = ({ data }) => self.postMessage(computeLineDiff(data.id, data.old, data.current));
