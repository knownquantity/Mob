export default {
  entry: 'index.js',
  goal: 'same',
  inputs() {
    return [
      ['slugify', 'Hello World'], ['slugify', '  Crème Brûlée!  '], ['slugify', ''], ['slugify', 'a--b__c', '_'],
      ['slugify', 'ALL CAPS 123'], ['slugify', 42], ['slugify', '---'], ['slugify', 'one'],
      ['wordCount', 'the cat and the hat'], ['wordCount', ''], ['wordCount', 'A a A'], ['wordCount', 'x, y; x!'],
      ['clamp', 5, 1, 10], ['clamp', -1, 0, 3], ['clamp', 9, 0, 3], ['clamp', 0, 0, 3], ['clamp', 3, 0, 3],
      ['clamp', 3, 3, 3], ['clamp', 2, 3, 3], ['clamp', 4, 3, 3], ['clamp', 1, 5, 2]
    ]
  },
  run(lib, [fn, ...args]) {
    return lib[fn](...args)
  }
}
