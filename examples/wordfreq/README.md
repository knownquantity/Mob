# Example: wordfreq

A tiny library with a deliberately slow function, for trying Mob end to end.

```sh
cp -r examples/wordfreq /tmp/wordfreq && cd /tmp/wordfreq
git init -q -b main && git add -A && git commit -qm "wordfreq"
mob init
```

Then make `topWords` faster (for example, count with a `Map` instead of
`indexOf`), commit, and `git push mob HEAD:main`. Change what it returns, and
the push is refused with the first input whose output differs.
