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
  "linked-list": `
class Node:
    def __init__(self, key, next):
        self.key, self.next = key, next

def put(head, key):  #=start
    return Node(key, head)  #=put

def get(head, key):
    node = head  #=look
    while node:
        if node.key == key:  #=compare
            return True  #=found
        node = node.next
    return False  #=none

def delete(head, key):
    before, node = None, head  #=begin
    while node:
        if node.key == key:  #=check
            break
        before, node = node, node.next
    if node is None:
        return head  #=absent
    if before is None:
        return node.next  #=first
    before.next = node.next  #=unlink
    return head`,
  "reverse-list": `
class Node:
    def __init__(self, key, next):
        self.key, self.next = key, next

def reverse(head):  #=start
    before, node = None, head
    while node:
        after = node.next  #=after
        node.next = before  #=turn
        before, node = node, after  #=on
    return before  #=done`,
  brackets: `
def matched(s):  #=start
    opens = {")": "(", "]": "[", "}": "{"}
    stack = []
    for ch in s:
        if ch not in opens:
            stack.append(ch)  #=push
        elif stack and stack[-1] == opens[ch]:
            stack.pop()  #=pop
        else:
            return False  #=wrong
    return not stack  #=done`,
  queue: `
class Queue:
    def __init__(self, size):
        self.slots = [None] * size
        self.head = self.count = 0

def put(q, x):  #=start
    if q.count == len(q.slots):
        return  #=full
    end = (q.head + q.count) % len(q.slots)
    q.slots[end] = x  #=add
    q.count += 1

def pop(q):
    if q.count == 0:
        return None  #=empty
    x = q.slots[q.head]
    q.slots[q.head] = None  #=take
    q.head = (q.head + 1) % len(q.slots)  #=move
    q.count -= 1
    return x`,
  bst: `
class Node:
    def __init__(self, key):
        self.key, self.left, self.right = key, None, None

def find(root, key):  #=start
    parent, node = None, root
    while node:
        if key == node.key:  #=compare
            break
        parent = node
        node = node.left if key < node.key else node.right
    return parent, node

def link(root, parent, key, child):
    # Hangs child under parent, on the side of key.
    if parent is None:
        return child
    if key < parent.key:
        parent.left = child
    else:
        parent.right = child
    return root

def put(root, key):
    parent, node = find(root, key)
    if node:
        return root  #=there
    return link(root, parent, key, Node(key))  #=add

def get(root, key):
    parent, node = find(root, key)
    return node is not None  #=get

def delete(root, key):
    parent, node = find(root, key)
    if node is None:
        return root  #=absent
    if node.left and node.right:  #=two
        parent, least = node, node.right
        while least.left:  #=least
            parent, least = least, least.left
        node.key = key = least.key  #=copy
        node = least
    child = node.left or node.right
    return link(root, parent, key, child)  #=out`,
  avl: `
class Node:
    def __init__(self, key):
        self.key, self.height = key, 1
        self.left = self.right = None

def height(node):
    return node.height if node else 0

def update(node):
    node.height = 1 + max(height(node.left), height(node.right))

def rotate_right(node):
    up = node.left
    node.left, up.right = up.right, node  #=right
    update(node)
    update(up)
    return up

def rotate_left(node):
    up = node.right
    node.right, up.left = up.left, node  #=left
    update(node)
    update(up)
    return up

def put(node, key):  #=start
    if node is None:
        return Node(key)  #=add
    if key == node.key:  #=compare
        return node  #=there
    if key < node.key:
        node.left = put(node.left, key)
    else:
        node.right = put(node.right, key)
    update(node)
    tilt = height(node.left) - height(node.right)  #=tilt
    if tilt > 1:
        if key > node.left.key:
            node.left = rotate_left(node.left)
        return rotate_right(node)
    if tilt < -1:
        if key < node.right.key:
            node.right = rotate_right(node.right)
        return rotate_left(node)
    return node`,
  heap: `
def put(heap, x):  #=start
    heap.append(x)  #=add
    i = len(heap) - 1
    while i > 0:
        up = (i - 1) // 2
        if heap[i] >= heap[up]:  #=up
            break
        heap[i], heap[up] = heap[up], heap[i]  #=rise
        i = up

def pop(heap):
    least, last = heap[0], heap.pop()  #=take
    if not heap:
        return least  #=only
    heap[0], i = last, 0  #=top
    while 2 * i + 1 < len(heap):
        child = 2 * i + 1
        if child + 1 < len(heap) and heap[child + 1] < heap[child]:
            child += 1
        if heap[i] <= heap[child]:  #=down
            break
        heap[i], heap[child] = heap[child], heap[i]  #=sink
        i = child
    return least  #=done`,
  bfs: `
from collections import deque

def bfs(graph, start):  #=start
    order, seen = [], {start}
    queue = deque([start])
    while queue:
        node = queue.popleft()  #=take
        order.append(node)
        for near in graph[node]:
            if near not in seen:  #=look
                seen.add(near)
                queue.append(near)  #=add
    return order  #=done`,
  dfs: `
def dfs(graph, node, order):  #=start
    order.append(node)  #=visit
    for near in graph[node]:
        if near not in order:  #=look
            dfs(graph, near, order)
    return order  #=back`,
  dijkstra: `
from math import inf

def dijkstra(graph, start):  #=start
    dist = {node: inf for node in graph}
    dist[start] = 0
    left = list(graph)
    while left:
        node = min(left, key=dist.get)  #=nearest
        if dist[node] == inf:
            break  #=cut
        left.remove(node)
        for near, weight in graph[node]:
            if dist[node] + weight < dist[near]:  #=compare
                dist[near] = dist[node] + weight  #=better
    return dist  #=done`,
  "bellman-ford": `
from math import inf

def bellman_ford(nodes, edges, start):  #=start
    dist = {node: inf for node in nodes}
    dist[start] = 0
    for _ in nodes:
        changed = False  #=pass
        for a, b, weight in edges:
            if dist[a] + weight < dist[b]:  #=compare
                dist[b] = dist[a] + weight  #=better
                changed = True
        if not changed:
            return dist  #=done
    return None  #=cycle`,
  coins: `
from math import inf

def coins(values, amount):  #=start
    best = [0] + [inf] * amount
    for total in range(1, amount + 1):
        for coin in values:
            if coin <= total and best[total - coin] + 1 < best[total]:  #=compare
                best[total] = best[total - coin] + 1  #=better
    return best[amount]  #=done`,
  rods: `
def rods(prices):  #=start
    best = [0] * (len(prices) + 1)
    for n in range(1, len(prices) + 1):
        for cut in range(1, n + 1):
            if best[n - cut] + prices[cut - 1] > best[n]:  #=compare
                best[n] = best[n - cut] + prices[cut - 1]  #=better
    return best[-1]  #=done`,
  lis: `
def lis(a):  #=start
    best = [1] * len(a)
    for i in range(1, len(a)):
        for j in range(i):
            if a[j] < a[i] and best[j] + 1 > best[i]:  #=compare
                best[i] = best[j] + 1  #=better
    return max(best)  #=done`,
  lcs: `
def lcs(s, t):  #=start
    table = [[0] * (len(t) + 1) for _ in range(len(s) + 1)]
    for i in range(1, len(s) + 1):
        for j in range(1, len(t) + 1):
            if s[i - 1] == t[j - 1]:
                table[i][j] = table[i - 1][j - 1] + 1  #=same
            else:
                table[i][j] = max(table[i - 1][j], table[i][j - 1])  #=most

    i, j, out = len(s), len(t), ""
    while i and j:
        if s[i - 1] == t[j - 1]:
            out = s[i - 1] + out
            i, j = i - 1, j - 1  #=take
        elif table[i - 1][j] >= table[i][j - 1]:
            i -= 1  #=up
        else:
            j -= 1  #=left
    return out  #=done`,
  "subset-sum": `
def subset_sum(values, target):  #=start
    can = [[True] + [False] * target]
    for value in values:
        above, now = can[-1], can[-1][:]  #=copy
        for total in range(value, target + 1):
            now[total] = above[total] or above[total - value]  #=cell
        can.append(now)
    return can[-1][target]  #=done`,
  fib: `
def fib(n):  #=start
    if n < 2:  #=call
        return n  #=base
    a = fib(n - 1)
    b = fib(n - 2)
    return a + b  #=sum`,
  "fib-memo": `
def fib(n, memo):  #=start
    if n in memo:  #=call
        return memo[n]  #=known
    if n < 2:
        return n  #=base
    memo[n] = fib(n - 1, memo) + fib(n - 2, memo)
    return memo[n]  #=sum`,
  subsets: `
def subsets(s):  #=start
    out, path = [], []

    def go(i):
        if i == len(s):
            out.append("".join(path))  #=out
            return
        path.append(s[i])  #=with
        go(i + 1)
        path.pop()  #=without
        go(i + 1)

    go(0)
    return out  #=done`,
  permutations: `
def permutations(s):  #=start
    out, path = [], []

    def go():
        if len(path) == len(s):
            out.append("".join(path))  #=out
            return
        for letter in s:
            if letter not in path:
                path.append(letter)  #=put
                go()
                path.pop()  #=back

    go()
    return out  #=done`,
  queens: `
def attacked(row, column, columns):
    return any(c == column or abs(c - column) == row - r
               for r, c in enumerate(columns))

def queens(n):  #=start
    columns = []

    def go():
        row = len(columns)
        if row == n:
            return True
        for column in range(n):
            if attacked(row, column, columns):  #=check
                continue
            columns.append(column)  #=put
            if go():
                return True
            columns.pop()  #=back
        return False  #=stuck

    found = go()
    return columns if found else None  #=done`,
};

export type Algorithm = keyof typeof written;

const NAMED = / {2}#=(\w+)$/;
const lines = (of: Algorithm) => written[of].trim().split("\n");
export const codeOf = (of: Algorithm): string[] => lines(of).map((line) => line.replace(NAMED, ""));
/** Where the lines with a name are, from 0. */
export const namedLines = (of: Algorithm): Map<string, number> =>
  new Map(lines(of).flatMap((line, i) => { const name = NAMED.exec(line)?.[1]; return name ? [[name, i] as const] : []; }));
