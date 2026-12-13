'use strict';
const { z } = require('zod');

const email = z.string().trim().toLowerCase().email('Invalid email address').max(254);
const password = z.string().min(8, 'Password must be at least 8 characters').max(128);

const register = z.object({ name: z.string().trim().min(1).max(80), email, password }).strict();
const login = z.object({ email, password: z.string().min(1).max(128) }).strict();

const todoFields = {
  title: z.string().trim().min(1, 'Title is required').max(200),
  description: z.string().trim().max(2000),
  completed: z.boolean(),
  priority: z.enum(['low', 'medium', 'high']),
  dueDate: z.string().datetime({ offset: true, message: 'dueDate must be an ISO-8601 date-time' }).nullable(),
  tags: z.array(z.string().trim().min(1).max(30)).max(10),
};

const createTodo = z
  .object({
    title: todoFields.title,
    description: todoFields.description.default(''),
    completed: todoFields.completed.default(false),
    priority: todoFields.priority.default('medium'),
    dueDate: todoFields.dueDate.default(null),
    tags: todoFields.tags.default([]),
  })
  .strict();

const updateTodo = z
  .object({
    title: todoFields.title,
    description: todoFields.description,
    completed: todoFields.completed,
    priority: todoFields.priority,
    dueDate: todoFields.dueDate,
    tags: todoFields.tags,
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update' });

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const listQuery = z.object({
  completed: bool.optional(),
  priority: todoFields.priority.optional(),
  tag: z.string().trim().min(1).max(30).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  sortBy: z.enum(['createdAt', 'updatedAt', 'dueDate', 'title']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

module.exports = { register, login, createTodo, updateTodo, listQuery };
