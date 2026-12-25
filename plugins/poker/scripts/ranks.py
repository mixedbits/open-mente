"""Export PokerKit's five-card rankings for offline use. See NOTICE."""
from base64 import b64encode
from json import dumps
from pathlib import Path
from struct import pack
from pokerkit.lookups import StandardLookup, Standard2Lookup, EightOrBetterLookup, Lookup

def encode(lookup):
    # Use PokerKit's prime products and flush bit. The array offset is the rank.
    entries = lookup._Lookup__entries
    keys = [None] * (1 + max(entry.index for entry in entries.values()))
    labels = {}
    for (product, flush), entry in entries.items():
        if isinstance(lookup, EightOrBetterLookup) and flush:
            continue  # Suits don't affect a qualifying low.
        assert keys[entry.index] is None
        keys[entry.index] = 2 * product + int(flush)
        label = entry.label.value
        labels[label] = max(entry.index, labels.get(label, -1))
    return dict(labels=sorted((i, name) for name, i in labels.items()),
                keys=b64encode(pack(f'<{len(keys)}I', *keys)).decode())

primes = {rank.value: value for rank, value in Lookup._Lookup__multipliers.items()}
tables = dict(high=encode(StandardLookup()), draw=encode(Standard2Lookup()), low=encode(EightOrBetterLookup()))
Path('src/ranks.json').write_text(dumps(dict(primes=primes, **tables), indent=2) + '\n')
