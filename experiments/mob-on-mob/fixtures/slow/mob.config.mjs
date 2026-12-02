export default {
  entry: 'index.js',
  goal: 'faster',
  inputs() {
    return [[5, 1, 10], [-1, 0, 3], [9, 0, 3], [0, 0, 3], [3, 0, 3], [3, 3, 3], [2, 3, 3], [4, 3, 3], [1, 5, 2], [7, -2, 8], [-9, -5, -1], [100, 0, 50]]
  },
  run(lib, args) {
    return lib.clamp(...args)
  }
}
