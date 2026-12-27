/**
 * The Python shown beside each run. `#=name` at a line's end names it for `runs.ts`, and isn't shown.
 * `code.test.ts` runs this very code: what is shown is what works.
 */
const written = {
  insertion: `
def insertion_sort(a):  #=start
    for i in range(1, len(a)):
        x = a[i]  #=take
        j = i
        while j > 0 and a[j - 1] > x:  #=compare
            a[j] = a[j - 1]  #=shift
            j -= 1
        a[j] = x  #=put
    return a  #=done`,
  selection: `
def selection_sort(a):  #=start
    for i in range(len(a) - 1):
        low = i  #=first
        for j in range(i + 1, len(a)):
            if a[j] < a[low]:  #=compare
                low = j  #=lower
        a[i], a[low] = a[low], a[i]  #=swap
    return a  #=done`,
  bubble: `
def bubble_sort(a):  #=start
    for end in range(len(a) - 1, 0, -1):
        swapped = False
        for j in range(end):
            if a[j] > a[j + 1]:  #=compare
                a[j], a[j + 1] = a[j + 1], a[j]  #=swap
                swapped = True
        if not swapped:  #=pass
            break
    return a  #=done`,
  merge: `
def merge_sort(a, lo, hi):  #=start
    # Sorts a[lo:hi]: hi itself is left out.
    if hi - lo < 2:
        return
    mid = (lo + hi) // 2  #=split
    merge_sort(a, lo, mid)
    merge_sort(a, mid, hi)
    out, i, j = [], lo, mid  #=halves
    while i < mid and j < hi:
        if a[i] <= a[j]:  #=compare
            out.append(a[i])  #=left
            i += 1
        else:
            out.append(a[j])  #=right
            j += 1
    out += a[i:mid] + a[j:hi]  #=rest
    a[lo:hi] = out  #=back`,
  quick: `
def quick_sort(a, lo, hi):  #=start
    # Sorts a[lo] to a[hi], both included.
    if lo >= hi:
        return
    pivot = a[hi]  #=pivot
    i = lo
    for j in range(lo, hi):
        if a[j] < pivot:  #=compare
            a[i], a[j] = a[j], a[i]  #=swap
            i += 1
    a[i], a[hi] = a[hi], a[i]  #=place
    quick_sort(a, lo, i - 1)
    quick_sort(a, i + 1, hi)`,
  counting: `
def counting_sort(a):  #=start
    count = [0] * (max(a) + 1)  #=zeros
    for x in a:
        count[x] += 1  #=tally
    for v in range(1, len(count)):
        count[v] += count[v - 1]  #=add
    out = [None] * len(a)  #=out
    for x in reversed(a):
        count[x] -= 1
        out[count[x]] = x  #=place
    return out  #=done`,
  radix: `
def radix_sort(a):  #=start
    place = 1
    while max(a) // place > 0:
        buckets = [[] for _ in range(10)]  #=empty
        for x in a:
            digit = x // place % 10
            buckets[digit].append(x)  #=drop
        a = [x for b in buckets for x in b]  #=collect
        place *= 10
    return a  #=done`,
  "binary-search": `
def binary_search(a, target):
    lo, hi = 0, len(a) - 1  #=start
    while lo <= hi:
        mid = (lo + hi) // 2  #=middle
        if a[mid] == target:
            return mid  #=found
        if a[mid] < target:
            lo = mid + 1  #=right
        else:
            hi = mid - 1  #=left
    return -1  #=none`,
  "pair-sum": `
def pair_sum(a, target):
    i, j = 0, len(a) - 1  #=start
    while i < j:
        total = a[i] + a[j]  #=add
        if total == target:
            return i, j  #=found
        if total < target:
            i += 1  #=up
        else:
            j -= 1  #=down
    return None  #=none`,
  "window-sum": `
def best_window(a, size):  #=start
    total = best = sum(a[:size])  #=first
    for end in range(size, len(a)):
        total += a[end] - a[end - size]  #=slide
        if total > best:
            best = total  #=better
    return best  #=done`,
  "longest-unique": `
def longest_unique(s):
    last, start, best = {}, 0, 0  #=start
    for end, ch in enumerate(s):
        if last.get(ch, -1) >= start:
            start = last[ch] + 1  #=jump
        last[ch] = end
        best = max(best, end - start + 1)  #=measure
    return best  #=done`,
  "hash-chaining": `
def find(table, key):  #=start
    chain = table[key % len(table)]  #=slot
    for i, other in enumerate(chain):
        if other == key:  #=compare
            return chain, i
    return chain, None  #=none

def put(table, key):
    chain, i = find(table, key)
    if i is None:  #=put
        chain.append(key)  #=add

def get(table, key):
    chain, i = find(table, key)
    return i is not None  #=get

def delete(table, key):
    chain, i = find(table, key)
    if i is not None:  #=delete
        chain.pop(i)  #=remove`,
  "hash-probing": `
GONE = "gone"  # a key was deleted here

def find(table, key):  #=start
    free = None  # where it could go
    for step in range(len(table)):
        i = (key + step) % len(table)  #=slot
        if table[i] is None:
            return None, i if free is None else free  #=none
        if table[i] == key:
            return i, free  #=found
        if table[i] == GONE and free is None:
            free = i  #=gone
    return None, free  #=full

def put(table, key):
    i, free = find(table, key)
    if i is None and free is not None:  #=put
        table[free] = key  #=add

def get(table, key):
    i, free = find(table, key)
    return i is not None  #=get

def delete(table, key):
    i, free = find(table, key)
    if i is not None:  #=delete
        table[i] = GONE  #=remove`,
};

export type Algorithm = keyof typeof written;

const NAMED = / {2}#=(\w+)$/;
const lines = (of: Algorithm) => written[of].trim().split("\n");
export const codeOf = (of: Algorithm): string[] => lines(of).map((line) => line.replace(NAMED, ""));
/** Where the lines with a name are, from 0. */
export const namedLines = (of: Algorithm): Map<string, number> =>
  new Map(lines(of).flatMap((line, i) => { const name = NAMED.exec(line)?.[1]; return name ? [[name, i] as const] : []; }));
