import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { createEnvironment, createTemplate, render } from "ttunlov:text/jinja2";

describe("render (one-shot)", () => {
  test("renders variables, conditionals, loops, and auto-escaping", () => {
    expect(render("Hello {{ name }}!", { name: "Ada" })).toBe("Hello Ada!");
    expect(
      render("{% for item in items %}{{ item }},{% endfor %}", { items: ["a", "b", "c"] }),
    ).toBe("a,b,c,");
    expect(render("{{ html }}", { html: "<b>hi</b>" }, { autoEscape: false })).toBe("<b>hi</b>");
    expect(render("{{ html }}", { html: "<b>hi</b>" }, { autoEscape: true })).toBe(
      "&lt;b&gt;hi&lt;&#x2F;b&gt;",
    );
  });

  test("supports custom functions and filters", () => {
    const output = render(
      "{{ add(2, 3) }} {{ word | shout }}",
      { word: "hello" },
      {
        functions: {
          add: (left, right) => Number(left) + Number(right),
        },
        filters: {
          shout: (input) => String(input).toUpperCase(),
        },
      },
    );
    expect(output).toBe("5 HELLO");
  });

  test("throws SyntaxError for invalid template syntax", () => {
    assertThrows(() => {
      render("{% if true %}unclosed");
    }, SyntaxError);
  });
});

describe("createTemplate", () => {
  test("compiles once and renders repeatedly with metadata and disposal", () => {
    const template = createTemplate("Hi {{ name | upper }}!", { autoEscape: true });
    expect(Object.prototype.toString.call(template)).toBe("[object Jinja2Template]");
    expect(template.source).toBe("Hi {{ name | upper }}!");
    expect(template.autoEscape).toBe(true);
    expect(template.disposed).toBe(false);

    expect(template.render({ name: "Ada" })).toBe("Hi ADA!");
    expect(template.render({ name: "<Grace>" })).toBe("Hi &lt;GRACE&gt;!");

    template[Symbol.dispose]();
    expect(template.disposed).toBe(true);
    template[Symbol.dispose]();
    assertThrows(() => {
      template.render({ name: "Ada" });
    }, TypeError);
  });
});

describe("createEnvironment", () => {
  test("supports named templates, inheritance, include, renderString, and deletion", () => {
    using environment = createEnvironment({
      autoEscape: true,
      templates: {
        "base.html": "<h1>{% block title %}{% endblock %}</h1>{% block body %}{% endblock %}",
        "page.html":
          '{% extends "base.html" %}{% block title %}{{ title }}{% endblock %}{% block body %}{% include "footer.html" %}{% endblock %}',
      },
    });
    expect(Object.prototype.toString.call(environment)).toBe("[object Jinja2Environment]");
    expect(environment.autoEscape).toBe(true);
    expect(environment.hasTemplate("base.html")).toBe(true);
    expect(environment.hasTemplate("footer.html")).toBe(false);

    environment.setTemplate("footer.html", "<span>{{ note }}</span>");
    expect(environment.hasTemplate("footer.html")).toBe(true);
    expect(environment.render("page.html", { title: "Docs", note: "OK" })).toBe(
      "<h1>Docs</h1><span>OK</span>",
    );
    assertThrows(() => {
      environment.renderString("{{ label | tag }}", { label: "x" });
    }, Error);

    environment.setFilter("tag", (input) => `[${String(input)}]`);
    environment.setFunction("double", (input) => Number(input) * 2);
    expect(environment.renderString("{{ double(4) | tag }}")).toBe("[8]");

    expect(environment.deleteTemplate("footer.html")).toBe(true);
    expect(environment.deleteTemplate("footer.html")).toBe(false);
    expect(environment.hasTemplate("footer.html")).toBe(false);
  });

  test("throws TypeError for non-function handlers and calls after disposal", () => {
    const environment = createEnvironment();
    assertThrows(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      environment.setFunction("bad", 123 as unknown as () => unknown);
    }, TypeError);
    assertThrows(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      environment.setFilter("bad", 123 as unknown as () => unknown);
    }, TypeError);

    environment[Symbol.dispose]();
    expect(environment.disposed).toBe(true);
    assertThrows(() => {
      environment.setTemplate("a", "b");
    }, TypeError);
    assertThrows(() => {
      environment.renderString("hi");
    }, TypeError);
  });
});

describe("comments, whitespace trimming, and raw blocks", () => {
  test("ignores comments and trims whitespace with dash delimiters", () => {
    expect(render("A{# hidden #}B")).toBe("AB");
    expect(render("A  {{- 'x' -}}  B")).toBe("AxB");
    expect(render("A  {%- if true -%}  yes  {%- endif -%}  B")).toBe("AyesB");
    expect(render("A  {#- comment -#}  B")).toBe("AB");
  });

  test("emits raw block content verbatim", () => {
    expect(render("{% raw %}{{ name }} {% if x %}{% endraw %}", { name: "Ada" })).toBe(
      "{{ name }} {% if x %}",
    );
    expect(render("A  {%- raw -%}  {{ x }}  {%- endraw -%}  B")).toBe("A{{ x }}B");
  });
});

describe("expressions and operators", () => {
  test("evaluates literals, arithmetic, concatenation, and precedence", () => {
    expect(render("{{ 1 + 2 * 3 }}")).toBe("7");
    expect(render("{{ (1 + 2) * 3 }}")).toBe("9");
    expect(render("{{ 7 // 2 }},{{ 7 % 2 }},{{ 2 ** 3 }},{{ -2 ** 2 }}")).toBe("3,1,8,-4");
    expect(render("{{ 0xff }},{{ 0o10 }},{{ 0b101 }},{{ 1_000 }}")).toBe("255,8,5,1000");
    expect(render("{{ 'hi ' ~ 'there' ~ 42 }}")).toBe("hi there42");
    expect(render("{{ 'ab' * 3 }}")).toBe("ababab");
    expect(render("{{ 'foo' 'bar' }}")).toBe("foobar");
    expect(render("{{ 'line1\\nline2' }}")).toBe("line1\nline2");
    expect(render("{{ -5 | abs }}")).toBe("5");
  });

  test("evaluates comparisons, logical operators, and ternary conditionals", () => {
    expect(render("{{ 1 < 2 and 2 < 3 }}")).toBe("true");
    expect(render("{{ 1 < 5 < 10 }}")).toBe("true");
    expect(render("{{ 1 < 20 < 10 }}")).toBe("false");
    expect(render("{{ 'a' in 'cat' }},{{ 'z' not in 'cat' }}")).toBe("true,true");
    expect(render("{{ 2 in [1, 2, 3] }},{{ 'k' in {'k': 1} }}")).toBe("true,true");
    expect(render("{{ '' or 'fallback' }},{{ 'ok' and 'next' }}")).toBe("fallback,next");
    expect(render("{{ 'yes' if active else 'no' }}", { active: true })).toBe("yes");
    expect(render("{{ 'yes' if active else 'no' }}", { active: false })).toBe("no");
    expect(render("{{ 'only' if false }}")).toBe("");
  });

  test("evaluates member access, negative indexing, slicing, and methods", () => {
    const context = {
      user: { name: "Ada", scores: [10, 20, 30, 40] },
      text: "abcdef",
      meta: { a: 1, b: 2 },
    };
    expect(render("{{ user.name }}:{{ user.scores[-1] }}", context)).toBe("Ada:40");
    expect(render("{{ user.scores[1:3] | join('-') }}", context)).toBe("20-30");
    expect(render("{{ user.scores[::-1] | join(',') }}", context)).toBe("40,30,20,10");
    expect(render("{{ text[1:5:2] }}:{{ text[::-1] }}", context)).toBe("bd:fedcba");
    expect(render("{{ user.missing.deep | default('none') }}", context)).toBe("none");
    expect(render("{{ meta.get('a') }},{{ meta.get('z', 9) }}", context)).toBe("1,9");
    expect(render("{{ 'a,b,c'.split(',') | join('|') }}")).toBe("a|b|c");
  });

  test("blocks prototype pollution and prototype chain property reads", () => {
    expect(render("{{ obj.__proto__ }}{{ obj.constructor }}{{ obj.prototype }}", { obj: {} })).toBe(
      "",
    );
    expect(render("{{ obj['toString'] }}", { obj: {} })).toBe("");
    const parsedDict = render("{% set d = {'__proto__': 'safe'} %}{{ d | length }}");
    expect(parsedDict).toBe("1");
  });
});

describe("control flow, scoping, and macros", () => {
  test("supports if/elif/else and loop metadata", () => {
    const ifTemplate = "{% if x > 10 %}big{% elif x > 0 %}pos{% else %}nonpos{% endif %}";
    expect(render(ifTemplate, { x: 20 })).toBe("big");
    expect(render(ifTemplate, { x: 5 })).toBe("pos");
    expect(render(ifTemplate, { x: 0 })).toBe("nonpos");

    const loopTemplate =
      "{% for item in items %}{{ loop.index }}/{{ loop.index0 }}/{{ loop.revindex }}/{{ loop.revindex0 }}/{{ loop.first }}/{{ loop.last }}/{{ loop.length }}/{{ loop.previtem | default('-') }}/{{ loop.nextitem | default('-') }};{% endfor %}";
    expect(render(loopTemplate, { items: ["a", "b"] })).toBe(
      "1/0/2/1/true/false/2/-/b;2/1/1/0/false/true/2/a/-;",
    );
  });

  test("supports for-else, filtering, tuple unpacking, loop.cycle, and loop.changed", () => {
    expect(render("{% for x in items %}{{ x }}{% else %}empty{% endfor %}", { items: [] })).toBe(
      "empty",
    );
    expect(
      render("{% for x in nums if x is even %}{{ x }}{% endfor %}", { nums: [1, 2, 3, 4] }),
    ).toBe("24");
    expect(
      render("{% for k, v in data | items %}{{ k }}={{ v }};{% endfor %}", {
        data: { x: 1, y: 2 },
      }),
    ).toBe("x=1;y=2;");
    expect(
      render(
        "{% for x in [1, 1, 2, 2, 3] %}{% if loop.changed(x) %}{{ x }}{% endif %}{% endfor %}",
      ),
    ).toBe("123");
    expect(render("{% for x in range(3) %}{{ loop.cycle('a', 'b') }}{% endfor %}")).toBe("aba");
  });

  test("supports set, block set, namespace mutation, with, filter block, and autoescape block", () => {
    expect(render("{% set a, b = [1, 2] %}{{ a + b }}")).toBe("3");
    expect(
      render("{% set label | upper %}hello {{ name }}{% endset %}{{ label }}", { name: "ada" }),
    ).toBe("HELLO ADA");
    expect(
      render(
        "{% set ns = namespace(total=0) %}{% for n in [1, 2, 3, 4] %}{% set ns.total = ns.total + n %}{% endfor %}{{ ns.total }}",
      ),
    ).toBe("10");
    expect(render("{% set x = 1 %}{% with x = 2, y = 3 %}{{ x + y }}{% endwith %}-{{ x }}")).toBe(
      "5-1",
    );
    expect(render("{% filter upper | trim %}  hello  {% endfilter %}")).toBe("HELLO");
    expect(
      render(
        "{% autoescape false %}{{ tag }}{% endautoescape %}",
        { tag: "<b>x</b>" },
        { autoEscape: true },
      ),
    ).toBe("<b>x</b>");
  });

  test("supports macros with defaults, kwargs, varargs, and call/caller", () => {
    const macroSource = [
      "{% macro badge(label, kind='info') %}<span class='{{ kind }}'>{{ label }}</span>{% endmacro %}",
      "{{ badge('ok') }}|{{ badge(kind='warn', label='<hi>') }}",
    ].join("");
    expect(render(macroSource, {}, { autoEscape: true })).toBe(
      "<span class='info'>ok</span>|<span class='warn'>&lt;hi&gt;</span>",
    );

    const callSource = [
      "{% macro box(title) %}[{{ title }}:{{ caller('inner') }}]{% endmacro %}",
      "{% call(part) box('T') %}body-{{ part }}{% endcall %}",
    ].join("");
    expect(render(callSource)).toBe("[T:body-inner]");
  });
});

describe("inheritance and includes", () => {
  test("supports multi-level extends, super(), and include ignore missing", () => {
    using environment = createEnvironment({
      autoEscape: true,
      templates: {
        "base.html":
          "<title>{% block title %}Base{% endblock %}</title><main>{% block body %}B{% endblock %}</main>",
        "child.html":
          '{% extends "base.html" %}{% block title %}{{ super() }} - Child{% endblock %}{% block body %}[{{ super() }}]{% endblock %}',
        "grandchild.html":
          '{% extends "child.html" %}{% block title %}{{ super() }} - Leaf{% endblock %}{% block body %}{{ super() }}{% include "missing.html" ignore missing %}{% endblock %}',
      },
    });

    expect(environment.render("grandchild.html")).toBe(
      "<title>Base - Child - Leaf</title><main>[B]</main>",
    );
  });

  test("supports include fallback lists and without context", () => {
    using environment = createEnvironment({
      templates: {
        "fallback.txt": "val={{ secret | default('none') }}",
        "main.txt":
          '{% include ["nope.txt", "fallback.txt"] without context %}|{% include "fallback.txt" %}',
      },
    });
    expect(environment.render("main.txt", { secret: "top" })).toBe("val=none|val=top");
  });

  test("throws Error on circular template inheritance", () => {
    using environment = createEnvironment({
      templates: {
        "a.html": '{% extends "b.html" %}',
        "b.html": '{% extends "a.html" %}',
      },
    });
    assertThrows(() => {
      environment.render("a.html");
    }, Error);
  });
});

describe("built-in filters", () => {
  test("supports string and escaping filters", () => {
    expect(render("{{ 'hello world' | upper }}")).toBe("HELLO WORLD");
    expect(render("{{ 'HELLO' | lower }}")).toBe("hello");
    expect(render("{{ 'hello world' | title }}")).toBe("Hello World");
    expect(render("{{ 'hELLO wORLD' | capitalize }}")).toBe("Hello world");
    expect(render("{{ '  hi  ' | trim }}:{{ '--hi--' | trim('-') }}")).toBe("hi:hi");
    expect(render("{{ 'a-b-c' | replace('-', '_') }}:{{ 'aaa' | replace('a', 'b', 2) }}")).toBe(
      "a_b_c:bba",
    );
    expect(render("{{ 'a b&c' | urlencode }}")).toBe("a%20b%26c");
    expect(render("{{ {'a': '1 2'} | urlencode }}")).toBe("a=1%202");
    expect(render("{{ 'a\\n\\nb' | indent(2) }}")).toBe("a\n\n  b");
    expect(render("{{ 'a\\n\\nb' | indent(2, first=true, blank=true) }}")).toBe("  a\n  \n  b");
    expect(render("{{ '<b>' | safe }}", {}, { autoEscape: true })).toBe("<b>");
    expect(render("{{ '<b>' | e }}", {}, { autoEscape: false })).toBe("&lt;b&gt;");
    expect(render("{{ {'a': 1} | tojson }}", {}, { autoEscape: true })).toBe('{"a":1}');
  });

  test("supports collection, numeric, and conversion filters", () => {
    expect(render("{{ missing | default('x') }}:{{ '' | d('y', true) }}")).toBe("x:y");
    expect(render("{{ [1, 2, 3] | length }}:{{ [1, 2, 3] | first }}:{{ [1, 2, 3] | last }}")).toBe(
      "3:1:3",
    );
    expect(render("{{ [3, 1, 2] | sort | join(',') }}")).toBe("1,2,3");
    expect(render("{{ [1, 2, 3] | reverse | join(',') }}:{{ 'abc' | reverse }}")).toBe("3,2,1:cba");
    expect(render("{{ -4 | abs }}:{{ 3.14159 | round(2) }}:{{ 3.1 | round(0, 'ceil') }}")).toBe(
      "4:3.14:4",
    );
    expect(render("{{ '42' | int }}:{{ 'ff' | int(0, 16) }}:{{ '3.5' | float }}")).toBe(
      "42:255:3.5",
    );
    expect(render("{{ 123 | string }}:{{ 'ab' | list | join('-') }}")).toBe("123:a-b");
    expect(render("{{ [1, 2, 3, 4, 5] | batch(2, 0) | tojson }}")).toBe("[[1,2],[3,4],[5,0]]");
    expect(render("{{ [1, 2, 3, 4, 5] | slice(2) | tojson }}")).toBe("[[1,2,3],[4,5]]");
    expect(render("{{ ['a', 'A', 'b'] | unique | join(',') }}")).toBe("a,b");
    expect(render("{{ [4, 2, 9] | min }}:{{ [4, 2, 9] | max }}:{{ [1, 2, 3] | sum }}")).toBe(
      "2:9:6",
    );
  });

  test("supports map, select, reject, selectattr, and rejectattr", () => {
    const users = [
      { name: "ada", active: true, score: 10 },
      { name: "bob", active: false, score: 20 },
      { name: "cyd", active: true, score: 30 },
    ];
    expect(
      render("{{ users | map(attribute='name') | map('upper') | join(',') }}", { users }),
    ).toBe("ADA,BOB,CYD");
    expect(render("{{ [1, 2, 3, 4] | select('even') | join(',') }}")).toBe("2,4");
    expect(render("{{ [1, 2, 3, 4] | reject('even') | join(',') }}")).toBe("1,3");
    expect(
      render("{{ users | selectattr('active') | map(attribute='name') | join(',') }}", { users }),
    ).toBe("ada,cyd");
    expect(
      render("{{ users | rejectattr('name', 'eq', 'bob') | sum(attribute='score') }}", { users }),
    ).toBe("40");
  });
});

describe("built-in tests and functions", () => {
  test("supports built-in tests and negation", () => {
    const template = [
      "{{ x is defined }},{{ missing is undefined }},{{ n is none }}",
      "{{ true is boolean }},{{ 4 is integer }},{{ 4.5 is float }},{{ 4 is number }}",
      "{{ 'hi' is string }},{{ [1] is sequence }},{{ {'a': 1} is mapping }},{{ [1] is iterable }}",
      "{{ 4 is even }},{{ 5 is odd }},{{ 9 is divisibleby 3 }}",
      "{{ 2 is in [1, 2] }},{{ 5 is eq 5 }},{{ 5 is ne 4 }},{{ 3 is lt 5 }},{{ 5 is le 5 }},{{ 6 is gt 5 }},{{ 5 is ge 5 }}",
      "{{ 1 is truthy }},{{ false is false }},{{ true is true }}",
      "{{ 'hello' is startingwith('he') }},{{ 'hello' is endingwith('lo') }}",
      "{{ 'abc' is lower }},{{ 'ABC' is upper }},{{ 'abc' is not upper }}",
    ].join("|");
    expect(render(template, { x: 1, n: null })).toBe(
      "true,true,true|true,true,true,true|true,true,true,true|true,true,true|true,true,true,true,true,true,true|true,true,true|true,true|true,true,true",
    );
  });

  test("supports range, dict, cycler, joiner, and lipsum", () => {
    expect(render("{{ range(1, 6, 2) | join(',') }}")).toBe("1,3,5");
    expect(render("{{ dict(a=1, b=2) | tojson }}")).toBe('{"a":1,"b":2}');
    expect(
      render("{% set c = cycler('odd', 'even') %}{{ c.next() }},{{ c.next() }},{{ c.current }}"),
    ).toBe("odd,even,odd");
    expect(
      render("{% set sep = joiner('|') %}{% for x in [1, 2, 3] %}{{ sep() }}{{ x }}{% endfor %}"),
    ).toBe("1|2|3");
    const lorem = render("{{ lipsum(2, false, 5, 5) }}");
    expect(lorem.split("\n").length).toBe(2);
  });
});

describe("error handling", () => {
  test("throws SyntaxError for malformed templates and Error for runtime errors", () => {
    assertThrows(() => render("{{ unclosed"), SyntaxError);
    assertThrows(() => render("{# unclosed"), SyntaxError);
    assertThrows(() => render("{% raw %}unclosed"), SyntaxError);
    assertThrows(() => render("{{ 'unterminated }}"), SyntaxError);
    assertThrows(() => render("{% block a %}x{% endblock b %}"), SyntaxError);
    assertThrows(() => render("{% unknown_tag %}"), SyntaxError);

    assertThrows(() => render("{{ 1 / 0 }}"), Error);
    assertThrows(() => render("{{ 1 // 0 }}"), Error);
    assertThrows(() => render("{{ [1, 2][::0] }}"), Error);
    assertThrows(() => render("{{ 'x' | nonexistent }}"), Error);
    assertThrows(() => render("{{ 1 is nonexistent }}"), Error);
    assertThrows(() => render("{{ x() }}", { x: 42 }), Error);
  });
});
