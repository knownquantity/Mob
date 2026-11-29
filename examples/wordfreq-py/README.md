# wordfreq-py

The `wordfreq` example in Python: `top_words` is deliberately slow, so a swarm has something to speed up.

```sh
cp -r "$(npm root -g)/@mobcomputing/mob/examples/wordfreq-py" /tmp/wordfreq-py && cd /tmp/wordfreq-py
git init -q -b main && git add -A && git commit -qm wordfreq-py
mob init
```

Mob runs each version of the code in its own `python3` process. Network access, new processes and writing files are refused while the gate runs your code. Python's audit hooks stop accidents, not a determined attacker, so run swarms you don't trust in a container or VM.
