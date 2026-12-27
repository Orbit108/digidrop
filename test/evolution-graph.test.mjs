import { strict as assert } from "node:assert";
import { test } from "node:test";
import { evolutionGraph } from "../.build/js/evolution-graph.js";

const forms = new Map(Object.entries({
  infant: ["parent"],
  parent: ["focus", "sibling", "child"],
  focus: ["child", "grandchild"],
  child: ["grandchild"],
  sibling: ["grandchild"],
  outsideParent: ["child"],
  grandchild: []
}).map(([id, evolutions]) => [id, { id, evolutions }]));

const levels = focus => evolutionGraph(forms, focus).map(({ level, forms }) => [level, forms.map(form => form.id)]);

test("图谱只显示直接的前置和后续形态，保留可直接到达的跨阶分支", () => {
  assert.deepEqual(levels("focus"), [
    [-1, ["parent"]], [0, ["focus"]], [1, ["child", "grandchild"]]
  ]);
});

test("切换中心后用新形态的直接分支重建图谱", () => {
  assert.deepEqual(levels("child"), [
    [-1, ["parent", "focus", "outsideParent"]], [0, ["child"]], [1, ["grandchild"]]
  ]);
  assert.deepEqual(levels("grandchild"), [[-1, ["focus", "child", "sibling"]], [0, ["grandchild"]]]);
  assert.deepEqual(levels("infant"), [[0, ["infant"]], [1, ["parent"]]]);
});
