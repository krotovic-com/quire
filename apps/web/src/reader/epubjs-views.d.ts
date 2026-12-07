declare module 'epubjs/src/managers/views/iframe' {
  export default class IframeView {
    constructor(section: unknown, options?: unknown);
    iframe?: HTMLIFrameElement;
    onLoad(event: Event, promise: unknown): void;
  }
}
