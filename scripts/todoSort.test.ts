import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sortTodoItems } from "../frontend/src/lib/storage.ts";

test("sortTodoItems pins starred uncompleted todos to the top and restores order when unstarred", () => {
  const base = [
    { id: "1", text: "普通 A", done: false, starred: false },
    { id: "2", text: "重要 B", done: false, starred: true },
    { id: "3", text: "已完成 C", done: true, starred: false },
    { id: "4", text: "已完成重要 D", done: true, starred: true },
    { id: "5", text: "重要 E", done: false, starred: true },
    { id: "6", text: "普通 F", done: false, starred: false },
  ];

  assert.deepEqual(
    sortTodoItems(base).map((x) => x.id),
    ["2", "5", "1", "6", "4", "3"],
  );

  // 取消 2 的星标后，只剩 5 置顶，2 回到原普通序列中
  const unstarred = base.map((x) => (x.id === "2" ? { ...x, starred: false } : x));
  assert.deepEqual(
    sortTodoItems(unstarred).map((x) => x.id),
    ["5", "1", "2", "6", "4", "3"],
  );
});

test("WidgetTodo distinguishes starred/unstarred glyphs and guards hover color on touch devices", () => {
  const todoTsx = fs.readFileSync(path.resolve("frontend/src/widgets/WidgetTodo.tsx"), "utf8");
  const css = fs.readFileSync(path.resolve("frontend/src/styles/app.css"), "utf8");

  assert.ok(todoTsx.includes("sortTodoItems("));
  assert.ok(todoTsx.includes('{t.starred ? "★" : "☆"}'));
  assert.ok(todoTsx.includes("aria-pressed={t.starred}"));
  assert.ok(todoTsx.includes("cloudTodosRef"));
  assert.ok(!todoTsx.includes('if (syncMode === "local") return;'));

  assert.ok(css.includes(".widget-todo .todo-item.is-starred"));
  assert.match(css, /@media \(hover: hover\)\s*\{\s*\.widget-todo \.todo-star:hover/);
});
