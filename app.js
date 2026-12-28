"use strict";

const storageKey = "ritm-planner.tasks.v1";
const statusNames = { backlog: "Бэклог", active: "В работе", done: "Готово" };
const priorityNames = { high: "Высокий", normal: "Обычный", low: "Низкий" };
const priorityOrder = { high: 0, normal: 1, low: 2 };
const byId = (id) => document.getElementById(id);
const board = byId("board");
const sprintSelect = byId("sprint-filter");
const queryField = byId("query");
const dialog = byId("task-dialog");
const form = byId("task-form");
const deleteButton = byId("delete-task");

let tasks = [];
let editingId = null;
let draggedId = null;
let opener = null;

function readTasks() {
  const raw = localStorage.getItem(storageKey);
  const items = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(items) || !items.every((item) =>
    item && typeof item.id === "string" && typeof item.title === "string"
    && typeof item.description === "string" && typeof item.sprint === "string"
    && typeof item.deadline === "string" && Object.hasOwn(statusNames, item.status)
    && Object.hasOwn(priorityNames, item.priority) && Number.isInteger(item.points)
    && item.points >= 0 && item.points <= 100
  )) {
    throw new Error("Недопустимый формат сохранённых задач.");
  }
  return items;
}

function showError(message) {
  const element = dialog.open ? byId("editor-error") : byId("notice");
  element.textContent = message;
  element.hidden = false;
}

function refresh() {
  try {
    tasks = readTasks();
    byId("notice").hidden = true;
  } catch {
    showError("Не удалось прочитать данные доски в этом браузере.");
  }
  render();
}

function saveTasks(change) {
  try {
    const next = change(readTasks());
    localStorage.setItem(storageKey, JSON.stringify(next));
    tasks = next;
  } catch {
    showError("Не удалось сохранить задачи. Проверьте доступ к хранилищу браузера.");
    return false;
  }
  byId("notice").hidden = true;
  render();
  return true;
}

function create(tag, className, label) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (label !== undefined) element.textContent = label;
  return element;
}

function localDateKey() {
  const now = new Date();
  const day = String(now.getDate()).padStart(2, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return [now.getFullYear(), month, day].join("-");
}

function displayDate(key) {
  return key.split("-").reverse().join(".");
}

function syncSprintOptions() {
  const previous = sprintSelect.value;
  const names = [...new Set(tasks.map((task) => task.sprint).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "ru"));
  sprintSelect.replaceChildren(new Option("Все спринты", ""));
  byId("sprint-options").replaceChildren();
  for (const name of names) {
    sprintSelect.add(new Option(name, name));
    byId("sprint-options").append(new Option(name, name));
  }
  sprintSelect.value = names.includes(previous) ? previous : "";
}

function updateSummary(scopedTasks) {
  const complete = scopedTasks.filter((task) => task.status === "done");
  const estimate = (items) => items.reduce((total, task) => total + task.points, 0);
  const percentage = scopedTasks.length ? Math.round(100 * complete.length / scopedTasks.length) : 0;
  byId("total-count").textContent = String(scopedTasks.length);
  byId("active-count").textContent = String(scopedTasks.filter((task) => task.status === "active").length);
  byId("progress-value").textContent = percentage + "%";
  byId("progress-bar").value = percentage;
  byId("points").textContent = estimate(complete) + " из " + estimate(scopedTasks) + " баллов";
}

function cardFor(task, today) {
  const card = create("article", "card");
  card.draggable = true;
  card.dataset.taskId = task.id;
  const openButton = create("button", "card-title", task.title);
  openButton.type = "button";
  openButton.addEventListener("click", () => openEditor(task, task.status, openButton));
  card.append(openButton);
  if (task.description) card.append(create("p", null, task.description));

  const meta = create("div", "card-meta");
  meta.append(create("span", task.priority, priorityNames[task.priority]));
  if (task.sprint) meta.append(create("span", null, task.sprint));
  if (task.deadline) {
    const overdue = task.status !== "done" && task.deadline < today;
    const label = (overdue ? "Просрочено · " : "") + displayDate(task.deadline);
    meta.append(create("span", overdue ? "overdue" : "", label));
  }
  if (task.points) meta.append(create("span", null, task.points + " б."));
  card.append(meta);

  card.addEventListener("dragstart", (event) => {
    draggedId = task.id;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", task.id);
  });
  card.addEventListener("dragend", () => {
    draggedId = null;
    board.querySelectorAll(".drag-target").forEach((column) => column.classList.remove("drag-target"));
  });
  return card;
}

function columnFor(status, items, today) {
  const section = create("section", "column");
  section.dataset.status = status;
  section.setAttribute("aria-label", statusNames[status]);
  const header = create("div", "column-header");
  const marker = create("span", "column-status");
  marker.setAttribute("aria-hidden", "true");
  const addButton = create("button", "column-add", "+");
  addButton.type = "button";
  addButton.setAttribute("aria-label", "Добавить задачу в колонку «" + statusNames[status] + "»");
  addButton.addEventListener("click", () => openEditor(null, status, addButton));
  header.append(marker, create("h2", null, statusNames[status]), create("span", "column-count", items.length), addButton);
  section.append(header);
  if (items.length) section.append(...items.map((task) => cardFor(task, today)));
  else section.append(create("p", "empty", "Нет задач"));

  section.addEventListener("dragover", (event) => {
    if (!draggedId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    section.classList.add("drag-target");
  });
  section.addEventListener("dragleave", (event) => {
    if (!section.contains(event.relatedTarget)) section.classList.remove("drag-target");
  });
  section.addEventListener("drop", (event) => {
    event.preventDefault();
    section.classList.remove("drag-target");
    const id = draggedId;
    draggedId = null;
    if (id && tasks.some((task) => task.id === id && task.status !== status)) {
      saveTasks((items) => items.map((task) => task.id === id ? { ...task, status } : task));
    }
  });
  return section;
}

function render() {
  syncSprintOptions();
  const scope = tasks.filter((task) => !sprintSelect.value || task.sprint === sprintSelect.value);
  updateSummary(scope);
  const query = queryField.value.trim().toLocaleLowerCase("ru");
  const matches = scope.filter((task) =>
    (task.title + "\n" + task.description).toLocaleLowerCase("ru").includes(query)
  );
  matches.sort((a, b) =>
    priorityOrder[a.priority] - priorityOrder[b.priority]
    || (a.deadline || "9999").localeCompare(b.deadline || "9999")
    || a.title.localeCompare(b.title, "ru")
  );
  const today = localDateKey();
  board.replaceChildren(...Object.keys(statusNames).map((status) =>
    columnFor(status, matches.filter((task) => task.status === status), today)
  ));
}

function openEditor(task, status, trigger) {
  editingId = task?.id ?? null;
  opener = trigger;
  form.reset();
  byId("editor-title").textContent = task ? "Редактировать задачу" : "Новая задача";
  byId("editor-error").hidden = true;
  byId("delete-confirmation").hidden = true;
  Object.assign(deleteButton, { hidden: !task, textContent: "Удалить" });
  const defaults = {
    title: "", description: "", priority: "normal", sprint: sprintSelect.value, deadline: "", points: 0, status
  };
  for (const [field, value] of Object.entries(defaults)) {
    const input = form.elements.namedItem(field);
    input.value = task?.[field] ?? value;
  }
  dialog.showModal();
  form.elements.namedItem("title").focus();
}

form.elements.namedItem("title").addEventListener("input", (event) => event.target.setCustomValidity(""));

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(form));
  for (const field of ["title", "description", "sprint"]) values[field] = values[field].trim();
  if (!values.title) {
    const title = form.elements.namedItem("title");
    title.setCustomValidity("Введите название задачи.");
    title.reportValidity();
    return;
  }
  const task = { ...values, points: Number(values.points), id: editingId ?? crypto.randomUUID() };
  const existingId = editingId;
  if (saveTasks((items) => existingId
    ? items.map((item) => item.id === existingId ? task : item)
    : [...items, task])) dialog.close();
});

deleteButton.addEventListener("click", () => {
  if (byId("delete-confirmation").hidden) {
    byId("delete-confirmation").hidden = false;
    deleteButton.textContent = "Подтвердить удаление";
    return;
  }
  if (saveTasks((items) => items.filter((task) => task.id !== editingId))) dialog.close();
});

dialog.addEventListener("close", () => {
  form.elements.namedItem("title").setCustomValidity("");
  const card = editingId && [...board.querySelectorAll("[data-task-id]")]
    .find((element) => element.dataset.taskId === editingId);
  const target = opener?.isConnected ? opener : card?.querySelector("button") ?? byId("new-task");
  target.focus();
});
byId("new-task").addEventListener("click", (event) => openEditor(null, "backlog", event.currentTarget));
byId("close-editor").addEventListener("click", () => dialog.close());
byId("cancel-editor").addEventListener("click", () => dialog.close());
queryField.addEventListener("input", render);
sprintSelect.addEventListener("change", render);
window.addEventListener("storage", (event) => {
  if (event.key === storageKey || event.key === null) refresh();
});
refresh();