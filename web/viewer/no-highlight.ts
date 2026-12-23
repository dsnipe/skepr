// The artifact viewer is one file that travels to every machine: it leaves out highlight.js and shows code plain,
// as it always did (the web app colours it: web/src/highlight.ts).
export default {
  highlight(): never {
    throw new Error('no highlighting in the artifact viewer')
  },
  getLanguage: () => undefined,
}
