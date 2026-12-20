/* Boilerplate code sets for the live code editor (C++, Java, Python). */
export const CODE_BOILERPLATES = {
  array: {
    label: 'Array & Strings',
    cpp: `#include <algorithm>
#include <iostream>
#include <string>
#include <vector>
using namespace std;

// Array & Strings boilerplate
vector<int> solve(const vector<int>& nums) {
    // TODO: write your solution here
    return nums;
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    vector<int> nums = {1, 2, 3, 4, 5};
    string text = "hello";

    // Example: reverse a string
    reverse(text.begin(), text.end());
    cout << text << '\\n';

    for (int x : solve(nums)) cout << x << ' ';
    cout << '\\n';
    return 0;
}
`,
    java: `import java.util.*;

public class Main {
    static List<Integer> solve(int[] nums) {
        // TODO: write your solution here
        List<Integer> result = new ArrayList<>();
        for (int n : nums) result.add(n);
        return result;
    }

    public static void main(String[] args) {
        int[] nums = {1, 2, 3, 4, 5};
        String text = "hello";

        // Example: reverse a string
        System.out.println(new StringBuilder(text).reverse());

        System.out.println(solve(nums));
    }
}
`,
    python: `# Array & Strings boilerplate
def solve(nums):
    # TODO: write your solution here
    return nums


if __name__ == "__main__":
    nums = [1, 2, 3, 4, 5]
    text = "hello"

    # Example: reverse a string
    print(text[::-1])
    print(solve(nums))
`,
  },

  linkedlist: {
    label: 'Linked List',
    cpp: `#include <iostream>
#include <vector>
using namespace std;

// Linked List boilerplate
struct ListNode {
    int val;
    ListNode* next;
    ListNode(int x) : val(x), next(nullptr) {}
};

ListNode* buildList(const vector<int>& values) {
    ListNode dummy(0);
    ListNode* tail = &dummy;
    for (int v : values) {
        tail->next = new ListNode(v);
        tail = tail->next;
    }
    return dummy.next;
}

ListNode* solve(ListNode* head) {
    // TODO: write your solution here
    return head;
}

int main() {
    ListNode* head = buildList({1, 2, 3, 4, 5});
    head = solve(head);
    for (ListNode* cur = head; cur; cur = cur->next) {
        cout << cur->val << ' ';
    }
    cout << '\\n';
    return 0;
}
`,
    java: `import java.util.*;

public class Main {
    static class ListNode {
        int val;
        ListNode next;

        ListNode(int val) {
            this.val = val;
        }
    }

    static ListNode buildList(int[] values) {
        ListNode dummy = new ListNode(0);
        ListNode tail = dummy;
        for (int v : values) {
            tail.next = new ListNode(v);
            tail = tail.next;
        }
        return dummy.next;
    }

    static ListNode solve(ListNode head) {
        // TODO: write your solution here
        return head;
    }

    public static void main(String[] args) {
        ListNode head = buildList(new int[]{1, 2, 3, 4, 5});
        head = solve(head);
        for (ListNode cur = head; cur != null; cur = cur.next) {
            System.out.print(cur.val + " ");
        }
        System.out.println();
    }
}
`,
    python: `# Linked List boilerplate
class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next


def build_list(values):
    dummy = ListNode()
    tail = dummy
    for value in values:
        tail.next = ListNode(value)
        tail = tail.next
    return dummy.next


def solve(head):
    # TODO: write your solution here
    return head


if __name__ == "__main__":
    head = build_list([1, 2, 3, 4, 5])
    head = solve(head)
    cur = head
    while cur:
        print(cur.val, end=" ")
        cur = cur.next
    print()
`,
  },

  stackqueue: {
    label: 'Stack & Queue',
    cpp: `#include <iostream>
#include <queue>
#include <stack>
#include <vector>
using namespace std;

// Stack & Queue boilerplate
int solve(const vector<int>& nums) {
    stack<int> st;
    queue<int> q;
    for (int x : nums) {
        st.push(x);
        q.push(x);
    }
    // TODO: write your solution here
    return st.empty() ? 0 : st.top();
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    vector<int> nums = {1, 2, 3, 4, 5};
    cout << solve(nums) << '\\n';
    return 0;
}
`,
    java: `import java.util.*;

public class Main {
    static int solve(int[] nums) {
        Deque<Integer> stack = new ArrayDeque<>();
        Queue<Integer> queue = new LinkedList<>();
        for (int x : nums) {
            stack.push(x);
            queue.offer(x);
        }
        // TODO: write your solution here
        return stack.isEmpty() ? 0 : stack.peek();
    }

    public static void main(String[] args) {
        int[] nums = {1, 2, 3, 4, 5};
        System.out.println(solve(nums));
    }
}
`,
    python: `from collections import deque


# Stack & Queue boilerplate
def solve(nums):
    stack = []
    queue = deque()
    for x in nums:
        stack.append(x)
        queue.append(x)
    # TODO: write your solution here
    return stack[-1] if stack else 0


if __name__ == "__main__":
    nums = [1, 2, 3, 4, 5]
    print(solve(nums))
`,
  },

  hashing: {
    label: 'Hashing',
    cpp: `#include <iostream>
#include <unordered_map>
#include <vector>
using namespace std;

// Hashing boilerplate
vector<int> solve(const vector<int>& nums, int target) {
    unordered_map<int, int> seen;
    for (int i = 0; i < (int)nums.size(); ++i) {
        int need = target - nums[i];
        if (seen.count(need)) return {seen[need], i};
        seen[nums[i]] = i;
    }
    return {};
}

int main() {
    vector<int> nums = {2, 7, 11, 15};
    vector<int> answer = solve(nums, 9);
    if (answer.size() == 2) cout << answer[0] << ' ' << answer[1] << '\\n';
    return 0;
}
`,
    java: `import java.util.*;

public class Main {
    static int[] solve(int[] nums, int target) {
        Map<Integer, Integer> seen = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            int need = target - nums[i];
            if (seen.containsKey(need)) return new int[]{seen.get(need), i};
            seen.put(nums[i], i);
        }
        return new int[]{};
    }

    public static void main(String[] args) {
        int[] nums = {2, 7, 11, 15};
        System.out.println(Arrays.toString(solve(nums, 9)));
    }
}
`,
    python: `# Hashing boilerplate
def solve(nums, target):
    seen = {}
    for i, value in enumerate(nums):
        need = target - value
        if need in seen:
            return [seen[need], i]
        seen[value] = i
    return []


if __name__ == "__main__":
    nums = [2, 7, 11, 15]
    print(solve(nums, 9))
`,
  },

  tree: {
    label: 'Tree',
    cpp: `#include <iostream>
#include <vector>
using namespace std;

// Tree boilerplate
struct TreeNode {
    int val;
    TreeNode* left;
    TreeNode* right;
    TreeNode(int x) : val(x), left(nullptr), right(nullptr) {}
};

TreeNode* buildTree(const vector<int>& values, int i = 0) {
    if (i >= (int)values.size() || values[i] == -1) return nullptr;
    TreeNode* node = new TreeNode(values[i]);
    node->left = buildTree(values, 2 * i + 1);
    node->right = buildTree(values, 2 * i + 2);
    return node;
}

void inorder(TreeNode* root, vector<int>& out) {
    if (!root) return;
    inorder(root->left, out);
    out.push_back(root->val);
    inorder(root->right, out);
}

int main() {
    TreeNode* root = buildTree({1, 2, 3, 4, 5, -1, 6});
    vector<int> order;
    inorder(root, order);
    for (int x : order) cout << x << ' ';
    cout << '\\n';
    return 0;
}
`,
    java: `import java.util.*;

public class Main {
    static class TreeNode {
        int val;
        TreeNode left, right;

        TreeNode(int val) {
            this.val = val;
        }
    }

    static TreeNode buildTree(int[] values, int i) {
        if (i >= values.length || values[i] == -1) return null;
        TreeNode node = new TreeNode(values[i]);
        node.left = buildTree(values, 2 * i + 1);
        node.right = buildTree(values, 2 * i + 2);
        return node;
    }

    static void inorder(TreeNode root, List<Integer> out) {
        if (root == null) return;
        inorder(root.left, out);
        out.add(root.val);
        inorder(root.right, out);
    }

    public static void main(String[] args) {
        TreeNode root = buildTree(new int[]{1, 2, 3, 4, 5, -1, 6}, 0);
        List<Integer> order = new ArrayList<>();
        inorder(root, order);
        System.out.println(order);
    }
}
`,
    python: `# Tree boilerplate
class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right


def build_tree(values, i=0):
    if i >= len(values) or values[i] == -1:
        return None
    node = TreeNode(values[i])
    node.left = build_tree(values, 2 * i + 1)
    node.right = build_tree(values, 2 * i + 2)
    return node


def inorder(root, out):
    if not root:
        return
    inorder(root.left, out)
    out.append(root.val)
    inorder(root.right, out)


if __name__ == "__main__":
    root = build_tree([1, 2, 3, 4, 5, -1, 6])
    order = []
    inorder(root, order)
    print(order)
`,
  },

  graph: {
    label: 'Graph',
    cpp: `#include <iostream>
#include <queue>
#include <utility>
#include <vector>
using namespace std;

// Graph boilerplate
void bfs(int start, const vector<vector<int>>& adj) {
    vector<bool> visited(adj.size(), false);
    queue<int> q;
    q.push(start);
    visited[start] = true;

    while (!q.empty()) {
        int u = q.front();
        q.pop();
        cout << u << ' ';
        for (int v : adj[u]) {
            if (!visited[v]) {
                visited[v] = true;
                q.push(v);
            }
        }
    }
}

int main() {
    int n = 5;
    vector<vector<int>> adj(n);
    vector<pair<int, int>> edges = {{0, 1}, {0, 2}, {1, 3}, {2, 4}};
    for (auto [u, v] : edges) {
        adj[u].push_back(v);
        adj[v].push_back(u);
    }
    bfs(0, adj);
    cout << '\\n';
    return 0;
}
`,
    java: `import java.util.*;

public class Main {
    static void bfs(int start, List<List<Integer>> adj) {
        boolean[] visited = new boolean[adj.size()];
        Queue<Integer> q = new LinkedList<>();
        q.offer(start);
        visited[start] = true;

        while (!q.isEmpty()) {
            int u = q.poll();
            System.out.print(u + " ");
            for (int v : adj.get(u)) {
                if (!visited[v]) {
                    visited[v] = true;
                    q.offer(v);
                }
            }
        }
    }

    public static void main(String[] args) {
        int n = 5;
        List<List<Integer>> adj = new ArrayList<>();
        for (int i = 0; i < n; i++) adj.add(new ArrayList<>());
        int[][] edges = {{0, 1}, {0, 2}, {1, 3}, {2, 4}};
        for (int[] e : edges) {
            adj.get(e[0]).add(e[1]);
            adj.get(e[1]).add(e[0]);
        }
        bfs(0, adj);
        System.out.println();
    }
}
`,
    python: `from collections import deque


# Graph boilerplate
def bfs(start, adj):
    visited = [False] * len(adj)
    queue = deque([start])
    visited[start] = True
    order = []
    while queue:
        u = queue.popleft()
        order.append(u)
        for v in adj[u]:
            if not visited[v]:
                visited[v] = True
                queue.append(v)
    return order


if __name__ == "__main__":
    n = 5
    adj = [[] for _ in range(n)]
    for u, v in [(0, 1), (0, 2), (1, 3), (2, 4)]:
        adj[u].append(v)
        adj[v].append(u)
    print(bfs(0, adj))
`,
  },

  trie: {
    label: 'Trie',
    cpp: `#include <array>
#include <iostream>
#include <string>
#include <vector>
using namespace std;

// Trie boilerplate
class Trie {
    struct Node {
        array<int, 26> next;
        bool end = false;
        Node() { next.fill(-1); }
    };
    vector<Node> nodes;

public:
    Trie() { nodes.emplace_back(); }

    void insert(const string& word) {
        int cur = 0;
        for (char ch : word) {
            int c = ch - 'a';
            if (nodes[cur].next[c] == -1) {
                nodes[cur].next[c] = (int)nodes.size();
                nodes.emplace_back();
            }
            cur = nodes[cur].next[c];
        }
        nodes[cur].end = true;
    }

    bool search(const string& word) const {
        int cur = 0;
        for (char ch : word) {
            int c = ch - 'a';
            if (nodes[cur].next[c] == -1) return false;
            cur = nodes[cur].next[c];
        }
        return nodes[cur].end;
    }
};

int main() {
    Trie trie;
    trie.insert("apple");
    cout << boolalpha << trie.search("apple") << ' ' << trie.search("app") << '\\n';
    return 0;
}
`,
    java: `import java.util.*;

public class Main {
    static class Trie {
        static class Node {
            Node[] next = new Node[26];
            boolean end;
        }

        private final Node root = new Node();

        void insert(String word) {
            Node cur = root;
            for (char ch : word.toCharArray()) {
                int c = ch - 'a';
                if (cur.next[c] == null) cur.next[c] = new Node();
                cur = cur.next[c];
            }
            cur.end = true;
        }

        boolean search(String word) {
            Node cur = root;
            for (char ch : word.toCharArray()) {
                int c = ch - 'a';
                if (cur.next[c] == null) return false;
                cur = cur.next[c];
            }
            return cur.end;
        }
    }

    public static void main(String[] args) {
        Trie trie = new Trie();
        trie.insert("apple");
        System.out.println(trie.search("apple") + " " + trie.search("app"));
    }
}
`,
    python: `# Trie boilerplate
class TrieNode:
    def __init__(self):
        self.children = {}
        self.end = False


class Trie:
    def __init__(self):
        self.root = TrieNode()

    def insert(self, word):
        cur = self.root
        for ch in word:
            if ch not in cur.children:
                cur.children[ch] = TrieNode()
            cur = cur.children[ch]
        cur.end = True

    def search(self, word):
        cur = self.root
        for ch in word:
            if ch not in cur.children:
                return False
            cur = cur.children[ch]
        return cur.end


if __name__ == "__main__":
    trie = Trie()
    trie.insert("apple")
    print(trie.search("apple"), trie.search("app"))
`,
  },

  heap: {
    label: 'Heap',
    cpp: `#include <functional>
#include <iostream>
#include <queue>
#include <vector>
using namespace std;

// Heap boilerplate using priority_queue
int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    priority_queue<int> maxHeap;
    priority_queue<int, vector<int>, greater<int>> minHeap;

    for (int x : {5, 1, 8, 3, 9}) {
        maxHeap.push(x);
        minHeap.push(x);
    }

    cout << "max: " << maxHeap.top() << '\\n';
    cout << "min: " << minHeap.top() << '\\n';

    // TODO: write your heap-based solution here
    return 0;
}
`,
    java: `import java.util.*;

public class Main {
    public static void main(String[] args) {
        PriorityQueue<Integer> maxHeap = new PriorityQueue<>(Collections.reverseOrder());
        PriorityQueue<Integer> minHeap = new PriorityQueue<>();

        for (int x : new int[]{5, 1, 8, 3, 9}) {
            maxHeap.offer(x);
            minHeap.offer(x);
        }

        System.out.println("max: " + maxHeap.peek());
        System.out.println("min: " + minHeap.peek());

        // TODO: write your heap-based solution here
    }
}
`,
    python: `import heapq


# Heap boilerplate (min-heap via heapq; negate values for a max-heap)
def solve(nums):
    min_heap = []
    max_heap = []
    for x in nums:
        heapq.heappush(min_heap, x)
        heapq.heappush(max_heap, -x)

    print("min:", min_heap[0])
    print("max:", -max_heap[0])
    # TODO: write your heap-based solution here


if __name__ == "__main__":
    solve([5, 1, 8, 3, 9])
`,
  },

  dp: {
    label: 'Dynamic Programming',
    cpp: `#include <iostream>
#include <vector>
using namespace std;

// Dynamic Programming boilerplate
int solve(int n) {
    // TODO: replace with your DP relation
    vector<int> dp(n + 1, 0);
    if (n >= 1) dp[1] = 1;
    for (int i = 2; i <= n; ++i) {
        dp[i] = dp[i - 1] + dp[i - 2];
    }
    return dp[n];
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    int n = 10;
    cout << solve(n) << '\\n';
    return 0;
}
`,
    java: `import java.util.*;

public class Main {
    static int solve(int n) {
        // TODO: replace with your DP relation
        int[] dp = new int[n + 1];
        dp[0] = 0;
        if (n >= 1) dp[1] = 1;
        for (int i = 2; i <= n; i++) {
            dp[i] = dp[i - 1] + dp[i - 2];
        }
        return dp[n];
    }

    public static void main(String[] args) {
        int n = 10;
        System.out.println(solve(n));
    }
}
`,
    python: `# Dynamic Programming boilerplate
def solve(n):
    # TODO: replace with your DP relation
    dp = [0] * (n + 1)
    if n >= 1:
        dp[1] = 1
    for i in range(2, n + 1):
        dp[i] = dp[i - 1] + dp[i - 2]
    return dp[n]


if __name__ == "__main__":
    print(solve(10))
`,
  },

  sorting: {
    label: 'Sorting & Searching',
    cpp: `#include <algorithm>
#include <iostream>
#include <vector>
using namespace std;

// Sorting & Searching boilerplate
int binarySearch(const vector<int>& nums, int target) {
    int lo = 0, hi = (int)nums.size() - 1;
    while (lo <= hi) {
        int mid = lo + (hi - lo) / 2;
        if (nums[mid] == target) return mid;
        if (nums[mid] < target) lo = mid + 1;
        else hi = mid - 1;
    }
    return -1;
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    vector<int> nums = {5, 2, 8, 1, 9, 3};
    sort(nums.begin(), nums.end());
    for (int x : nums) cout << x << ' ';
    cout << "\\nindex of 8: " << binarySearch(nums, 8) << '\\n';
    return 0;
}
`,
    java: `import java.util.*;

public class Main {
    static int binarySearch(int[] nums, int target) {
        int lo = 0, hi = nums.length - 1;
        while (lo <= hi) {
            int mid = lo + (hi - lo) / 2;
            if (nums[mid] == target) return mid;
            if (nums[mid] < target) lo = mid + 1;
            else hi = mid - 1;
        }
        return -1;
    }

    public static void main(String[] args) {
        int[] nums = {5, 2, 8, 1, 9, 3};
        Arrays.sort(nums);
        System.out.println(Arrays.toString(nums));
        System.out.println("index of 8: " + binarySearch(nums, 8));
    }
}
`,
    python: `# Sorting & Searching boilerplate
def binary_search(nums, target):
    lo, hi = 0, len(nums) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if nums[mid] == target:
            return mid
        if nums[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1


if __name__ == "__main__":
    nums = sorted([5, 2, 8, 1, 9, 3])
    print(nums)
    print("index of 8:", binary_search(nums, 8))
`,
  },
};

export default CODE_BOILERPLATES;
