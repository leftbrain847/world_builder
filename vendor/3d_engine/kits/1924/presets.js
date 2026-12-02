// 1924 presets: building and town specs as JSON in ./presets/ (index.json lists them per spec kind). The studio loads
// them from here; games and tests can read the same files.
export const presets = { url: new URL('./presets/', import.meta.url).href };
