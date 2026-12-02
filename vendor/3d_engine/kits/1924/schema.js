// 1924 patches to the spec schemas (specs.js): the era's default seed and colours (as tokens from colors.js), the
// default interior, the office variant label, and period hats. '*' applies to every spec kind with that field.
export const schema = {
  '*': { seed: { default: 1924 } },
  building: {
    trim: { default: 'cream' },
    'roof.color': { default: 'slate' },
    'facade.awning.color': { default: 'forest' },
    'facade.awning.stripe': { default: 'cream' },
    'facade.sign.color': { default: 'gold' },
    'facade.sign.board': { default: 'black' },
    'interior.kind': { default: 'shop' },
    'interior.variant': { label: 'Office variant', help: 'Office interiors only.' },
  },
  character: { 'body.hair_color': { default: 'brown' } },
  outfit: {
    'hat.style': { options: ['none', 'cap', 'fedora', 'boater', 'cloche', 'bowler'] },
    'hat.color': { default: 'charcoal' },
    'top.color': { default: 'white' },
    'bottom.color': { default: 'charcoal' },
    'shoes.color': { default: 'black' },
  },
};
