import { compare, type Picture } from "./vision.ts";

export type Ask = { id: number; before: Picture; after: Picture; care: number };

self.onmessage = (e: MessageEvent<Ask>) => {
  const { id, before, after, care } = e.data;
  self.postMessage({ id, report: compare(before, after, { care }) });
};
