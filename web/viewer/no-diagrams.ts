// The artifact viewer is one file that travels to every machine: it leaves out mermaid (a megabyte and more) and shows a
// diagram's source as code, where the web app draws it (plugins/chat/markdown.tsx drawDiagram).
export default {
  initialize() {},
  render(): Promise<never> {
    return Promise.reject(new Error('no diagrams in the artifact viewer'))
  },
}
