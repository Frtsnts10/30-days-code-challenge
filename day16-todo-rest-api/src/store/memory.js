'use strict';
const { randomUUID } = require('node:crypto');

/** In-memory store: used by the tests and by STORE=memory demo mode. Same interface as store/mongo.js. */
function createMemoryStore() {
  const users = new Map();
  const todos = new Map();
  const dup = () => Object.assign(new Error('Duplicate'), { code: 'DUPLICATE' });

  return {
    async connect() {},
    async close() {},
    async createUser({ name, email, passwordHash }) {
      if ([...users.values()].some((u) => u.email === email)) throw dup();
      const user = { id: randomUUID(), name, email, passwordHash, createdAt: new Date().toISOString() };
      users.set(user.id, user);
      return user;
    },
    async findUserByEmail(email) {
      return [...users.values()].find((u) => u.email === email) || null;
    },
    async findUserById(id) {
      return users.get(id) || null;
    },
    async createTodo(userId, data) {
      const now = new Date().toISOString();
      const todo = { id: randomUUID(), userId, ...data, createdAt: now, updatedAt: now };
      todos.set(todo.id, todo);
      return todo;
    },
    async listTodos(userId, { completed, priority, tag, q, sortBy, order, page, limit }) {
      let rows = [...todos.values()].filter((t) => t.userId === userId);
      if (completed !== undefined) rows = rows.filter((t) => t.completed === completed);
      if (priority) rows = rows.filter((t) => t.priority === priority);
      if (tag) rows = rows.filter((t) => t.tags.includes(tag));
      if (q) {
        const n = q.toLowerCase();
        rows = rows.filter((t) => t.title.toLowerCase().includes(n) || t.description.toLowerCase().includes(n));
      }
      const dir = order === 'asc' ? 1 : -1;
      // Todos without a dueDate always sort last, like MongoDB's null handling is made explicit here.
      rows.sort((a, b) => {
        const x = a[sortBy], y = b[sortBy];
        if (x === y) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        return (x < y ? -1 : 1) * dir;
      });
      return { items: rows.slice((page - 1) * limit, page * limit), total: rows.length };
    },
    async getTodo(userId, id) {
      const t = todos.get(id);
      return t && t.userId === userId ? t : null;
    },
    async updateTodo(userId, id, patch) {
      const t = await this.getTodo(userId, id);
      if (!t) return null;
      Object.assign(t, patch, { updatedAt: new Date().toISOString() });
      return t;
    },
    async deleteTodo(userId, id) {
      return (await this.getTodo(userId, id)) ? todos.delete(id) : false;
    },
    async stats(userId) {
      const rows = [...todos.values()].filter((t) => t.userId === userId);
      const now = new Date().toISOString();
      const completed = rows.filter((t) => t.completed).length;
      return {
        total: rows.length,
        completed,
        pending: rows.length - completed,
        overdue: rows.filter((t) => !t.completed && t.dueDate && t.dueDate < now).length,
      };
    },
  };
}

module.exports = { createMemoryStore };
