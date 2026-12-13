'use strict';
const mongoose = require('mongoose');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** MongoDB store (Mongoose). Same interface as store/memory.js. */
function createMongoStore(uri) {
  const conn = mongoose.createConnection();
  const toJSON = {
    versionKey: false,
    transform: (_doc, ret) => {
      ret.id = String(ret._id);
      delete ret._id;
      if (ret.userId) ret.userId = String(ret.userId);
      for (const k of ['dueDate', 'createdAt', 'updatedAt']) if (ret[k] instanceof Date) ret[k] = ret[k].toISOString();
      return ret;
    },
  };

  const User = conn.model(
    'User',
    new mongoose.Schema(
      { name: String, email: { type: String, unique: true, required: true }, passwordHash: { type: String, required: true } },
      { timestamps: true, toJSON },
    ),
  );
  const Todo = conn.model(
    'Todo',
    new mongoose.Schema(
      {
        userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
        title: { type: String, required: true },
        description: { type: String, default: '' },
        completed: { type: Boolean, default: false },
        priority: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
        dueDate: { type: Date, default: null },
        tags: { type: [String], default: [] },
      },
      { timestamps: true, toJSON },
    ),
  );

  const json = (doc) => (doc ? doc.toJSON() : null);
  const own = (userId, id) => (mongoose.isValidObjectId(id) ? { _id: id, userId } : null);

  return {
    async connect() {
      await conn.openUri(uri, { serverSelectionTimeoutMS: 5000 });
      await Promise.all([User.init(), Todo.init()]);
    },
    async close() {
      await conn.close();
    },
    async createUser(data) {
      try {
        return json(await User.create(data));
      } catch (e) {
        if (e.code === 11000) throw Object.assign(new Error('Duplicate'), { code: 'DUPLICATE' });
        throw e;
      }
    },
    async findUserByEmail(email) {
      return json(await User.findOne({ email }));
    },
    async findUserById(id) {
      return mongoose.isValidObjectId(id) ? json(await User.findById(id)) : null;
    },
    createTodo: async (userId, data) => json(await Todo.create({ ...data, userId })),
    async listTodos(userId, { completed, priority, tag, q, sortBy, order, page, limit }) {
      const filter = { userId };
      if (completed !== undefined) filter.completed = completed;
      if (priority) filter.priority = priority;
      if (tag) filter.tags = tag;
      if (q) {
        const rx = new RegExp(escapeRegex(q), 'i');
        filter.$or = [{ title: rx }, { description: rx }];
      }
      const dir = order === 'asc' ? 1 : -1;
      // _id as tie-breaker keeps pagination stable.
      const [docs, total] = await Promise.all([
        Todo.find(filter).sort({ [sortBy]: dir, _id: dir }).skip((page - 1) * limit).limit(limit),
        Todo.countDocuments(filter),
      ]);
      return { items: docs.map(json), total };
    },
    async getTodo(userId, id) {
      const f = own(userId, id);
      return f ? json(await Todo.findOne(f)) : null;
    },
    async updateTodo(userId, id, patch) {
      const f = own(userId, id);
      return f ? json(await Todo.findOneAndUpdate(f, { $set: patch }, { new: true })) : null;
    },
    async deleteTodo(userId, id) {
      const f = own(userId, id);
      return f ? (await Todo.deleteOne(f)).deletedCount === 1 : false;
    },
    async stats(userId) {
      const uid = new mongoose.Types.ObjectId(userId);
      const [total, completed, overdue] = await Promise.all([
        Todo.countDocuments({ userId: uid }),
        Todo.countDocuments({ userId: uid, completed: true }),
        Todo.countDocuments({ userId: uid, completed: false, dueDate: { $lt: new Date() } }),
      ]);
      return { total, completed, pending: total - completed, overdue };
    },
  };
}

module.exports = { createMongoStore };
