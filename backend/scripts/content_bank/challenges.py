"""20 multi-language coding challenges to top C++, Python, and Java up to 50 each."""

from __future__ import annotations

from dataclasses import dataclass

from app.models.entities import ProgrammingLang

PY, CPP, JAVA = ProgrammingLang.python, ProgrammingLang.cpp, ProgrammingLang.java

STARTER_CODE: dict[ProgrammingLang, str] = {
    PY: "# Read the input, solve the task, and print the answer.\n",
    CPP: (
        "#include <bits/stdc++.h>\n"
        "using namespace std;\n\n"
        "int main() {\n"
        "    // Read the input, solve the task, and print the answer.\n"
        "    return 0;\n"
        "}\n"
    ),
    JAVA: (
        "import java.util.*;\n\n"
        "public class Main {\n"
        "    public static void main(String[] args) {\n"
        "        Scanner in = new Scanner(System.in);\n"
        "        // Read the input, solve the task, and print the answer.\n"
        "    }\n"
        "}\n"
    ),
}


def wrap_cpp(body: str) -> str:
    return "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n" + body + "\n    return 0;\n}\n"


def wrap_java(body: str) -> str:
    return (
        "import java.util.*;\n\n"
        "public class Main {\n"
        "    public static void main(String[] args) {\n"
        "        Scanner in = new Scanner(System.in);\n"
        + body
        + "\n    }\n"
        "}\n"
    )


XP_BY_DIFFICULTY = {1: 50, 2: 60, 3: 75, 4: 90}


@dataclass(frozen=True)
class ChallengeSpec:
    key: str
    title: str
    topic: str
    difficulty: int
    statement: str
    cases: tuple[tuple[str, str], ...]
    python_code: str
    cpp_body: str
    java_body: str

    @property
    def xp_reward(self) -> int:
        return XP_BY_DIFFICULTY.get(self.difficulty, 60)

    def solution_for(self, lang: ProgrammingLang) -> str:
        if lang == PY:
            return self.python_code
        if lang == CPP:
            return wrap_cpp(self.cpp_body)
        return wrap_java(self.java_body)


NEW_CHALLENGES: tuple[ChallengeSpec, ...] = (
    ChallengeSpec(
        key="celsius-to-kelvin",
        title="Temperature in Kelvin",
        topic="Variables and arithmetic",
        difficulty=1,
        statement="Read an integer temperature c in Celsius (-273 to 1000). Print the whole-number temperature in Kelvin (K = c + 273).",
        cases=(("0", "273"), ("25", "298"), ("-273", "0"), ("100", "373"), ("-40", "233")),
        python_code="c = int(input())\nprint(c + 273)\n",
        cpp_body="    int c;\n    cin >> c;\n    cout << c + 273 << endl;",
        java_body="        int c = in.nextInt();\n        System.out.println(c + 273);",
    ),
    ChallengeSpec(
        key="triangle-perimeter",
        title="Triangle Validity and Perimeter",
        topic="Conditionals",
        difficulty=1,
        statement="Read three positive integers a, b, and c on one line. If they can form a valid triangle (each side is strictly less than the sum of the other two), print its perimeter. Otherwise print Invalid.",
        cases=(("3 4 5", "12"), ("1 2 3", "Invalid"), ("5 5 5", "15"), ("2 10 3", "Invalid"), ("7 8 9", "24")),
        python_code=(
            "a, b, c = map(int, input().split())\n"
            "if a + b > c and a + c > b and b + c > a:\n"
            "    print(a + b + c)\n"
            "else:\n"
            "    print(\"Invalid\")\n"
        ),
        cpp_body=(
            "    long long a, b, c;\n"
            "    cin >> a >> b >> c;\n"
            "    if (a + b > c && a + c > b && b + c > a) cout << a + b + c << endl;\n"
            "    else cout << \"Invalid\" << endl;"
        ),
        java_body=(
            "        long a = in.nextLong(), b = in.nextLong(), c = in.nextLong();\n"
            "        if (a + b > c && a + c > b && b + c > a) System.out.println(a + b + c);\n"
            "        else System.out.println(\"Invalid\");"
        ),
    ),
    ChallengeSpec(
        key="sum-even-range",
        title="Sum of Even Numbers up to N",
        topic="For loops",
        difficulty=1,
        statement="Read an integer n (1 to 10000). Print the sum of all even integers from 2 to n inclusive (print 0 if n is 1).",
        cases=(("6", "12"), ("1", "0"), ("10", "30"), ("7", "12"), ("100", "2550")),
        python_code="n = int(input())\nprint(sum(range(2, n + 1, 2)))\n",
        cpp_body=(
            "    int n;\n"
            "    cin >> n;\n"
            "    long long total = 0;\n"
            "    for (int i = 2; i <= n; i += 2) total += i;\n"
            "    cout << total << endl;"
        ),
        java_body=(
            "        int n = in.nextInt();\n"
            "        long total = 0;\n"
            "        for (int i = 2; i <= n; i += 2) total += i;\n"
            "        System.out.println(total);"
        ),
    ),
    ChallengeSpec(
        key="count-divisible",
        title="Count Multiples in a Range",
        topic="Loops and modulo",
        difficulty=1,
        statement="Read three integers a, b, and k on one line (1 <= a <= b <= 10000, 1 <= k <= 1000). Print how many integers from a to b inclusive are divisible by k.",
        cases=(("1 10 3", "3"), ("5 15 5", "3"), ("7 11 4", "1"), ("1 1 2", "0"), ("10 20 2", "6")),
        python_code="a, b, k = map(int, input().split())\nprint(sum(1 for x in range(a, b + 1) if x % k == 0))\n",
        cpp_body=(
            "    int a, b, k, count = 0;\n"
            "    cin >> a >> b >> k;\n"
            "    for (int x = a; x <= b; x++) if (x % k == 0) count++;\n"
            "    cout << count << endl;"
        ),
        java_body=(
            "        int a = in.nextInt(), b = in.nextInt(), k = in.nextInt(), count = 0;\n"
            "        for (int x = a; x <= b; x++) if (x % k == 0) count++;\n"
            "        System.out.println(count);"
        ),
    ),
    ChallengeSpec(
        key="digit-count",
        title="Count Digits of an Integer",
        topic="While loops",
        difficulty=1,
        statement="Read an integer n (-1000000000 to 1000000000). Print how many base-10 digits n has (ignore any minus sign; 0 has 1 digit).",
        cases=(("4096", "4"), ("0", "1"), ("-75", "2"), ("9", "1"), ("1000000000", "10")),
        python_code=(
            "n = abs(int(input()))\n"
            "if n == 0:\n"
            "    print(1)\n"
            "else:\n"
            "    c = 0\n"
            "    while n > 0:\n"
            "        c += 1\n"
            "        n //= 10\n"
            "    print(c)\n"
        ),
        cpp_body=(
            "    long long n;\n"
            "    cin >> n;\n"
            "    if (n < 0) n = -n;\n"
            "    int c = (n == 0) ? 1 : 0;\n"
            "    while (n > 0) { c++; n /= 10; }\n"
            "    cout << c << endl;"
        ),
        java_body=(
            "        long n = Math.abs(in.nextLong());\n"
            "        int c = (n == 0) ? 1 : 0;\n"
            "        while (n > 0) { c++; n /= 10; }\n"
            "        System.out.println(c);"
        ),
    ),
    ChallengeSpec(
        key="collatz-steps",
        title="Collatz Steps to One",
        topic="While loops",
        difficulty=2,
        statement="Read a positive integer n (1 to 10000). Repeatedly replace n with n / 2 if n is even, or 3 * n + 1 if n is odd, until n becomes 1. Print the number of steps taken.",
        cases=(("6", "8"), ("1", "0"), ("3", "7"), ("16", "4"), ("27", "111")),
        python_code=(
            "n = int(input())\n"
            "steps = 0\n"
            "while n != 1:\n"
            "    n = n // 2 if n % 2 == 0 else 3 * n + 1\n"
            "    steps += 1\n"
            "print(steps)\n"
        ),
        cpp_body=(
            "    long long n;\n"
            "    cin >> n;\n"
            "    int steps = 0;\n"
            "    while (n != 1) {\n"
            "        n = (n % 2 == 0) ? (n / 2) : (3 * n + 1);\n"
            "        steps++;\n"
            "    }\n"
            "    cout << steps << endl;"
        ),
        java_body=(
            "        long n = in.nextLong();\n"
            "        int steps = 0;\n"
            "        while (n != 1) {\n"
            "            n = (n % 2 == 0) ? (n / 2) : (3 * n + 1);\n"
            "            steps++;\n"
            "        }\n"
            "        System.out.println(steps);"
        ),
    ),
    ChallengeSpec(
        key="second-largest",
        title="Second Largest Distinct Number",
        topic="Arrays and lists",
        difficulty=2,
        statement="Read n (1 to 100), then n integers on the next line. Print the second largest distinct integer, or None if all numbers are identical.",
        cases=(
            ("5\n4 9 2 9 7", "7"),
            ("3\n5 5 5", "None"),
            ("4\n-10 -3 -20 -1", "-3"),
            ("1\n42", "None"),
            ("4\n10 20 30 40", "30"),
        ),
        python_code=(
            "n = int(input())\n"
            "vals = sorted(set(map(int, input().split())), reverse=True)\n"
            "print(vals[1] if len(vals) >= 2 else \"None\")\n"
        ),
        cpp_body=(
            "    int n;\n"
            "    cin >> n;\n"
            "    set<int> s;\n"
            "    for (int i = 0; i < n; i++) { int x; cin >> x; s.insert(x); }\n"
            "    if (s.size() < 2) cout << \"None\" << endl;\n"
            "    else { auto it = s.rbegin(); ++it; cout << *it << endl; }"
        ),
        java_body=(
            "        int n = in.nextInt();\n"
            "        TreeSet<Integer> set = new TreeSet<>();\n"
            "        for (int i = 0; i < n; i++) set.add(in.nextInt());\n"
            "        if (set.size() < 2) System.out.println(\"None\");\n"
            "        else { set.pollLast(); System.out.println(set.last()); }"
        ),
    ),
    ChallengeSpec(
        key="count-above-average",
        title="Count Above Average",
        topic="Arrays and lists",
        difficulty=2,
        statement="Read n (1 to 100), then n integers on the next line. Print how many of those integers are strictly greater than the exact arithmetic mean of the list.",
        cases=(
            ("4\n2 4 6 8", "2"),
            ("3\n5 5 5", "0"),
            ("5\n1 2 3 4 10", "1"),
            ("1\n7", "0"),
            ("4\n-4 -2 0 10", "1"),
        ),
        python_code=(
            "n = int(input())\n"
            "vals = list(map(int, input().split()))\n"
            "total = sum(vals)\n"
            "print(sum(1 for v in vals if v * n > total))\n"
        ),
        cpp_body=(
            "    int n;\n"
            "    cin >> n;\n"
            "    vector<long long> a(n);\n"
            "    long long total = 0;\n"
            "    for (int i = 0; i < n; i++) { cin >> a[i]; total += a[i]; }\n"
            "    int count = 0;\n"
            "    for (long long x : a) if (x * n > total) count++;\n"
            "    cout << count << endl;"
        ),
        java_body=(
            "        int n = in.nextInt();\n"
            "        long[] a = new long[n];\n"
            "        long total = 0;\n"
            "        for (int i = 0; i < n; i++) { a[i] = in.nextLong(); total += a[i]; }\n"
            "        int count = 0;\n"
            "        for (long x : a) if (x * n > total) count++;\n"
            "        System.out.println(count);"
        ),
    ),
    ChallengeSpec(
        key="rotate-array-right",
        title="Rotate Array Right by K",
        topic="Arrays and lists",
        difficulty=2,
        statement="Read n (1 to 100) and k (0 to 1000) on the first line, then n integers on the second line. Rotate the list to the right by k positions and print the result separated by single spaces.",
        cases=(
            ("5 2\n1 2 3 4 5", "4 5 1 2 3"),
            ("4 0\n7 8 9 10", "7 8 9 10"),
            ("3 5\n10 20 30", "20 30 10"),
            ("1 4\n9", "9"),
            ("4 4\n2 4 6 8", "2 4 6 8"),
        ),
        python_code=(
            "n, k = map(int, input().split())\n"
            "a = input().split()\n"
            "k %= n\n"
            "res = a[-k:] + a[:-k] if k else a\n"
            "print(\" \".join(res))\n"
        ),
        cpp_body=(
            "    int n, k;\n"
            "    cin >> n >> k;\n"
            "    vector<int> a(n);\n"
            "    for (int i = 0; i < n; i++) cin >> a[i];\n"
            "    k %= n;\n"
            "    for (int i = 0; i < n; i++) {\n"
            "        if (i) cout << \" \";\n"
            "        cout << a[(i - k + n) % n];\n"
            "    }\n"
            "    cout << endl;"
        ),
        java_body=(
            "        int n = in.nextInt(), k = in.nextInt() % n;\n"
            "        int[] a = new int[n];\n"
            "        for (int i = 0; i < n; i++) a[i] = in.nextInt();\n"
            "        StringJoiner out = new StringJoiner(\" \");\n"
            "        for (int i = 0; i < n; i++) out.add(String.valueOf(a[(i - k + n) % n]));\n"
            "        System.out.println(out);"
        ),
    ),
    ChallengeSpec(
        key="running-prefix-sum",
        title="Running Prefix Sums",
        topic="Arrays and loops",
        difficulty=2,
        statement="Read n (1 to 100), then n integers on the next line. Print n space-separated integers where the i-th output is the sum of the first i input numbers.",
        cases=(
            ("4\n1 2 3 4", "1 3 6 10"),
            ("3\n5 -2 7", "5 3 10"),
            ("1\n-8", "-8"),
            ("5\n0 0 0 0 0", "0 0 0 0 0"),
            ("4\n10 20 30 40", "10 30 60 100"),
        ),
        python_code=(
            "n = int(input())\n"
            "vals = list(map(int, input().split()))\n"
            "acc = 0\n"
            "out = []\n"
            "for v in vals:\n"
            "    acc += v\n"
            "    out.append(str(acc))\n"
            "print(\" \".join(out))\n"
        ),
        cpp_body=(
            "    int n;\n"
            "    cin >> n;\n"
            "    long long acc = 0;\n"
            "    for (int i = 0; i < n; i++) {\n"
            "        long long x;\n"
            "        cin >> x;\n"
            "        acc += x;\n"
            "        if (i) cout << \" \";\n"
            "        cout << acc;\n"
            "    }\n"
            "    cout << endl;"
        ),
        java_body=(
            "        int n = in.nextInt();\n"
            "        long acc = 0;\n"
            "        StringJoiner out = new StringJoiner(\" \");\n"
            "        for (int i = 0; i < n; i++) {\n"
            "            acc += in.nextLong();\n"
            "            out.add(String.valueOf(acc));\n"
            "        }\n"
            "        System.out.println(out);"
        ),
    ),
    ChallengeSpec(
        key="merge-sorted-lists",
        title="Merge Two Sorted Lists",
        topic="Arrays and sorting",
        difficulty=3,
        statement="Read n and m (1 to 100 each) on the first line, n non-decreasing integers on the second line, and m non-decreasing integers on the third line. Print all n + m integers merged in non-decreasing order, separated by single spaces.",
        cases=(
            ("3 3\n1 4 7\n2 3 8", "1 2 3 4 7 8"),
            ("1 2\n5\n1 5", "1 5 5"),
            ("2 2\n-5 0\n-3 2", "-5 -3 0 2"),
            ("3 1\n2 4 6\n1", "1 2 4 6"),
            ("2 3\n10 20\n1 2 3", "1 2 3 10 20"),
        ),
        python_code=(
            "n, m = map(int, input().split())\n"
            "a = list(map(int, input().split()))\n"
            "b = list(map(int, input().split()))\n"
            "i = j = 0\n"
            "out = []\n"
            "while i < n and j < m:\n"
            "    if a[i] <= b[j]:\n"
            "        out.append(a[i]); i += 1\n"
            "    else:\n"
            "        out.append(b[j]); j += 1\n"
            "out.extend(a[i:])\n"
            "out.extend(b[j:])\n"
            "print(\" \".join(map(str, out)))\n"
        ),
        cpp_body=(
            "    int n, m;\n"
            "    cin >> n >> m;\n"
            "    vector<int> a(n), b(m), out;\n"
            "    for (int i = 0; i < n; i++) cin >> a[i];\n"
            "    for (int j = 0; j < m; j++) cin >> b[j];\n"
            "    int i = 0, j = 0;\n"
            "    while (i < n && j < m) out.push_back(a[i] <= b[j] ? a[i++] : b[j++]);\n"
            "    while (i < n) out.push_back(a[i++]);\n"
            "    while (j < m) out.push_back(b[j++]);\n"
            "    for (size_t k = 0; k < out.size(); k++) cout << (k ? \" \" : \"\") << out[k];\n"
            "    cout << endl;"
        ),
        java_body=(
            "        int n = in.nextInt(), m = in.nextInt();\n"
            "        int[] a = new int[n], b = new int[m];\n"
            "        for (int i = 0; i < n; i++) a[i] = in.nextInt();\n"
            "        for (int j = 0; j < m; j++) b[j] = in.nextInt();\n"
            "        int i = 0, j = 0;\n"
            "        StringJoiner out = new StringJoiner(\" \");\n"
            "        while (i < n && j < m) out.add(String.valueOf(a[i] <= b[j] ? a[i++] : b[j++]));\n"
            "        while (i < n) out.add(String.valueOf(a[i++]));\n"
            "        while (j < m) out.add(String.valueOf(b[j++]));\n"
            "        System.out.println(out);"
        ),
    ),
    ChallengeSpec(
        key="most-frequent-letter",
        title="Most Frequent Lowercase Letter",
        topic="Strings and counting",
        difficulty=2,
        statement="Read a single word of lowercase English letters (1 to 200 characters). Print the letter that appears most often. If there is a tie, print the alphabetically earliest letter.",
        cases=(("banana", "a"), ("mississippi", "i"), ("z", "z"), ("aabbcc", "a"), ("programming", "g")),
        python_code=(
            "s = input().strip()\n"
            "best = min(set(s), key=lambda ch: (-s.count(ch), ch))\n"
            "print(best)\n"
        ),
        cpp_body=(
            "    string s;\n"
            "    cin >> s;\n"
            "    int freq[26] = {0};\n"
            "    for (char c : s) freq[c - 'a']++;\n"
            "    int best = 0;\n"
            "    for (int i = 1; i < 26; i++) if (freq[i] > freq[best]) best = i;\n"
            "    cout << char('a' + best) << endl;"
        ),
        java_body=(
            "        String s = in.next();\n"
            "        int[] freq = new int[26];\n"
            "        for (char c : s.toCharArray()) freq[c - 'a']++;\n"
            "        int best = 0;\n"
            "        for (int i = 1; i < 26; i++) if (freq[i] > freq[best]) best = i;\n"
            "        System.out.println((char) ('a' + best));"
        ),
    ),
    ChallengeSpec(
        key="anagram-check",
        title="Anagram Checker",
        topic="Strings and sorting",
        difficulty=2,
        statement="Read two lowercase words on separate lines. Print Yes if they are anagrams of each other (contain the exact same letters with the same counts), otherwise print No.",
        cases=(
            ("listen\nsilent", "Yes"),
            ("hello\nworld", "No"),
            ("aab\naba", "Yes"),
            ("aab\nabb", "No"),
            ("code\ndeco", "Yes"),
        ),
        python_code="a = input().strip()\nb = input().strip()\nprint(\"Yes\" if sorted(a) == sorted(b) else \"No\")\n",
        cpp_body=(
            "    string a, b;\n"
            "    cin >> a >> b;\n"
            "    sort(a.begin(), a.end());\n"
            "    sort(b.begin(), b.end());\n"
            "    cout << (a == b ? \"Yes\" : \"No\") << endl;"
        ),
        java_body=(
            "        char[] a = in.next().toCharArray(), b = in.next().toCharArray();\n"
            "        Arrays.sort(a);\n"
            "        Arrays.sort(b);\n"
            "        System.out.println(Arrays.equals(a, b) ? \"Yes\" : \"No\");"
        ),
    ),
    ChallengeSpec(
        key="title-case-words",
        title="Capitalize Every Word",
        topic="Strings",
        difficulty=2,
        statement="Read one line of lowercase words separated by single spaces. Print the line with the first letter of every word capitalized.",
        cases=(
            ("hello world", "Hello World"),
            ("bytequest coding arena", "Bytequest Coding Arena"),
            ("python", "Python"),
            ("a b c", "A B C"),
            ("learn every day", "Learn Every Day"),
        ),
        python_code="words = input().split()\nprint(\" \".join(w[0].upper() + w[1:] for w in words))\n",
        cpp_body=(
            "    string line;\n"
            "    getline(cin, line);\n"
            "    bool start = true;\n"
            "    for (char &c : line) {\n"
            "        if (c == ' ') start = true;\n"
            "        else if (start) { c = toupper(c); start = false; }\n"
            "    }\n"
            "    cout << line << endl;"
        ),
        java_body=(
            "        String line = in.nextLine().trim();\n"
            "        String[] words = line.split(\" \");\n"
            "        StringJoiner out = new StringJoiner(\" \");\n"
            "        for (String w : words) out.add(Character.toUpperCase(w.charAt(0)) + w.substring(1));\n"
            "        System.out.println(out);"
        ),
    ),
    ChallengeSpec(
        key="balanced-parentheses",
        title="Balanced Parentheses",
        topic="Stacks and strings",
        difficulty=3,
        statement="Read a string consisting only of '(' and ')' characters (length 1 to 200). Print Balanced if every opening parenthesis has a matching closing parenthesis in valid order, otherwise print Unbalanced.",
        cases=(
            ("(()())", "Balanced"),
            ("(()", "Unbalanced"),
            (")(", "Unbalanced"),
            ("()()()", "Balanced"),
            ("((()))()", "Balanced"),
        ),
        python_code=(
            "s = input().strip()\n"
            "depth = 0\n"
            "ok = True\n"
            "for ch in s:\n"
            "    depth += 1 if ch == '(' else -1\n"
            "    if depth < 0:\n"
            "        ok = False\n"
            "        break\n"
            "print(\"Balanced\" if ok and depth == 0 else \"Unbalanced\")\n"
        ),
        cpp_body=(
            "    string s;\n"
            "    cin >> s;\n"
            "    int depth = 0;\n"
            "    bool ok = true;\n"
            "    for (char c : s) {\n"
            "        depth += (c == '(' ? 1 : -1);\n"
            "        if (depth < 0) { ok = false; break; }\n"
            "    }\n"
            "    cout << (ok && depth == 0 ? \"Balanced\" : \"Unbalanced\") << endl;"
        ),
        java_body=(
            "        String s = in.next();\n"
            "        int depth = 0;\n"
            "        boolean ok = true;\n"
            "        for (char c : s.toCharArray()) {\n"
            "            depth += (c == '(' ? 1 : -1);\n"
            "            if (depth < 0) { ok = false; break; }\n"
            "        }\n"
            "        System.out.println(ok && depth == 0 ? \"Balanced\" : \"Unbalanced\");"
        ),
    ),
    ChallengeSpec(
        key="matrix-diagonal-sum",
        title="Main Diagonal Sum",
        topic="Nested loops",
        difficulty=2,
        statement="Read an integer n (1 to 20), followed by an n by n grid of integers (n lines of n integers). Print the sum of the main diagonal elements (row == column).",
        cases=(
            ("3\n1 2 3\n4 5 6\n7 8 9", "15"),
            ("1\n42", "42"),
            ("2\n-1 4\n3 7", "6"),
            ("3\n0 1 2\n3 0 4\n5 6 0", "0"),
            ("2\n10 20\n30 40", "50"),
        ),
        python_code=(
            "n = int(input())\n"
            "total = 0\n"
            "for r in range(n):\n"
            "    row = list(map(int, input().split()))\n"
            "    total += row[r]\n"
            "print(total)\n"
        ),
        cpp_body=(
            "    int n;\n"
            "    cin >> n;\n"
            "    long long total = 0;\n"
            "    for (int r = 0; r < n; r++) {\n"
            "        for (int c = 0; c < n; c++) {\n"
            "            long long v;\n"
            "            cin >> v;\n"
            "            if (r == c) total += v;\n"
            "        }\n"
            "    }\n"
            "    cout << total << endl;"
        ),
        java_body=(
            "        int n = in.nextInt();\n"
            "        long total = 0;\n"
            "        for (int r = 0; r < n; r++) {\n"
            "            for (int c = 0; c < n; c++) {\n"
            "                long v = in.nextLong();\n"
            "                if (r == c) total += v;\n"
            "            }\n"
            "        }\n"
            "        System.out.println(total);"
        ),
    ),
    ChallengeSpec(
        key="is-sorted-ascending",
        title="Check Non-Decreasing Order",
        topic="Functions and arrays",
        difficulty=2,
        statement="Read n (1 to 100), then n integers on the next line. Print Sorted if every element is less than or equal to the next element, otherwise print Unsorted.",
        cases=(
            ("5\n1 2 2 5 9", "Sorted"),
            ("4\n1 5 3 8", "Unsorted"),
            ("1\n10", "Sorted"),
            ("3\n3 2 1", "Unsorted"),
            ("4\n-5 -2 0 4", "Sorted"),
        ),
        python_code=(
            "n = int(input())\n"
            "a = list(map(int, input().split()))\n"
            "print(\"Sorted\" if all(a[i] <= a[i + 1] for i in range(n - 1)) else \"Unsorted\")\n"
        ),
        cpp_body=(
            "    int n;\n"
            "    cin >> n;\n"
            "    vector<int> a(n);\n"
            "    for (int i = 0; i < n; i++) cin >> a[i];\n"
            "    bool ok = true;\n"
            "    for (int i = 0; i + 1 < n; i++) if (a[i] > a[i + 1]) ok = false;\n"
            "    cout << (ok ? \"Sorted\" : \"Unsorted\") << endl;"
        ),
        java_body=(
            "        int n = in.nextInt();\n"
            "        int[] a = new int[n];\n"
            "        for (int i = 0; i < n; i++) a[i] = in.nextInt();\n"
            "        boolean ok = true;\n"
            "        for (int i = 0; i + 1 < n; i++) if (a[i] > a[i + 1]) ok = false;\n"
            "        System.out.println(ok ? \"Sorted\" : \"Unsorted\");"
        ),
    ),
    ChallengeSpec(
        key="binary-search-index",
        title="Binary Search Position",
        topic="Searching",
        difficulty=3,
        statement="Read n (1 to 1000) and target t on the first line, then n strictly increasing integers on the second line. Print the 0-based index of t using binary search, or -1 if t is not present.",
        cases=(
            ("5 7\n1 3 5 7 9", "3"),
            ("4 6\n2 4 8 10", "-1"),
            ("1 5\n5", "0"),
            ("6 -2\n-10 -2 0 4 9 12", "1"),
            ("5 1\n1 2 3 4 5", "0"),
        ),
        python_code=(
            "n, target = map(int, input().split())\n"
            "a = list(map(int, input().split()))\n"
            "lo, hi, ans = 0, n - 1, -1\n"
            "while lo <= hi:\n"
            "    mid = (lo + hi) // 2\n"
            "    if a[mid] == target:\n"
            "        ans = mid\n"
            "        break\n"
            "    if a[mid] < target:\n"
            "        lo = mid + 1\n"
            "    else:\n"
            "        hi = mid - 1\n"
            "print(ans)\n"
        ),
        cpp_body=(
            "    int n, target;\n"
            "    cin >> n >> target;\n"
            "    vector<int> a(n);\n"
            "    for (int i = 0; i < n; i++) cin >> a[i];\n"
            "    int lo = 0, hi = n - 1, ans = -1;\n"
            "    while (lo <= hi) {\n"
            "        int mid = lo + (hi - lo) / 2;\n"
            "        if (a[mid] == target) { ans = mid; break; }\n"
            "        if (a[mid] < target) lo = mid + 1;\n"
            "        else hi = mid - 1;\n"
            "    }\n"
            "    cout << ans << endl;"
        ),
        java_body=(
            "        int n = in.nextInt(), target = in.nextInt();\n"
            "        int[] a = new int[n];\n"
            "        for (int i = 0; i < n; i++) a[i] = in.nextInt();\n"
            "        int lo = 0, hi = n - 1, ans = -1;\n"
            "        while (lo <= hi) {\n"
            "            int mid = lo + (hi - lo) / 2;\n"
            "            if (a[mid] == target) { ans = mid; break; }\n"
            "            if (a[mid] < target) lo = mid + 1;\n"
            "            else hi = mid - 1;\n"
            "        }\n"
            "        System.out.println(ans);"
        ),
    ),
    ChallengeSpec(
        key="unique-elements-order",
        title="Unique Elements in Order",
        topic="Arrays and lists",
        difficulty=3,
        statement="Read n (1 to 100), then n integers on the next line. Print each distinct integer once in the order of its first appearance, separated by single spaces.",
        cases=(
            ("6\n4 2 4 7 2 9", "4 2 7 9"),
            ("4\n5 5 5 5", "5"),
            ("5\n1 2 3 4 5", "1 2 3 4 5"),
            ("1\n-3", "-3"),
            ("6\n9 1 9 2 1 3", "9 1 2 3"),
        ),
        python_code=(
            "n = int(input())\n"
            "seen = set()\n"
            "out = []\n"
            "for x in map(int, input().split()):\n"
            "    if x not in seen:\n"
            "        seen.add(x)\n"
            "        out.append(str(x))\n"
            "print(\" \".join(out))\n"
        ),
        cpp_body=(
            "    int n;\n"
            "    cin >> n;\n"
            "    unordered_set<int> seen;\n"
            "    bool first = true;\n"
            "    for (int i = 0; i < n; i++) {\n"
            "        int x;\n"
            "        cin >> x;\n"
            "        if (seen.insert(x).second) {\n"
            "            if (!first) cout << \" \";\n"
            "            cout << x;\n"
            "            first = false;\n"
            "        }\n"
            "    }\n"
            "    cout << endl;"
        ),
        java_body=(
            "        int n = in.nextInt();\n"
            "        LinkedHashSet<Integer> seen = new LinkedHashSet<>();\n"
            "        for (int i = 0; i < n; i++) seen.add(in.nextInt());\n"
            "        StringJoiner out = new StringJoiner(\" \");\n"
            "        for (int x : seen) out.add(String.valueOf(x));\n"
            "        System.out.println(out);"
        ),
    ),
    ChallengeSpec(
        key="two-sum-exists",
        title="Pair Sum Target Check",
        topic="Searching and algorithms",
        difficulty=4,
        statement="Read n (2 to 1000) and target sum t on the first line, then n integers on the second line. Print Yes if there exist two distinct indices i != j such that a[i] + a[j] == t, otherwise print No.",
        cases=(
            ("4 9\n2 7 11 15", "Yes"),
            ("4 8\n1 2 3 4", "No"),
            ("3 6\n3 3 1", "Yes"),
            ("2 5\n5 0", "Yes"),
            ("4 -3\n-5 2 4 7", "Yes"),
        ),
        python_code=(
            "n, target = map(int, input().split())\n"
            "seen = set()\n"
            "found = False\n"
            "for x in map(int, input().split()):\n"
            "    if target - x in seen:\n"
            "        found = True\n"
            "        break\n"
            "    seen.add(x)\n"
            "print(\"Yes\" if found else \"No\")\n"
        ),
        cpp_body=(
            "    int n;\n"
            "    long long target;\n"
            "    cin >> n >> target;\n"
            "    unordered_set<long long> seen;\n"
            "    bool found = false;\n"
            "    for (int i = 0; i < n; i++) {\n"
            "        long long x;\n"
            "        cin >> x;\n"
            "        if (seen.count(target - x)) found = true;\n"
            "        seen.insert(x);\n"
            "    }\n"
            "    cout << (found ? \"Yes\" : \"No\") << endl;"
        ),
        java_body=(
            "        int n = in.nextInt();\n"
            "        long target = in.nextLong();\n"
            "        HashSet<Long> seen = new HashSet<>();\n"
            "        boolean found = false;\n"
            "        for (int i = 0; i < n; i++) {\n"
            "            long x = in.nextLong();\n"
            "            if (seen.contains(target - x)) found = true;\n"
            "            seen.add(x);\n"
            "        }\n"
            "        System.out.println(found ? \"Yes\" : \"No\");"
        ),
    ),
)
