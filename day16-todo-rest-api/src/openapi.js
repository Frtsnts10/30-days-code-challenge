'use strict';

const ref = (n) => ({ $ref: `#/components/schemas/${n}` });
const json = (schema) => ({ 'application/json': { schema } });
const err = (description) => ({ description, content: json(ref('Error')) });
const secured = [{ bearerAuth: [] }];
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'Todo id' };

function buildSpec() {
  const spec = {
    openapi: '3.0.3',
    info: {
      title: 'Todo List REST API',
      version: '1.0.0',
      description: 'Per-user todo lists with JWT authentication. Register or log in, click **Authorize** and paste the token.',
    },
    tags: [{ name: 'Auth' }, { name: 'Todos' }],
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      schemas: {
        Error: { type: 'object', properties: { error: { type: 'string' }, details: { type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, message: { type: 'string' } } } } } },
        User: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, email: { type: 'string', format: 'email' }, createdAt: { type: 'string', format: 'date-time' } } },
        AuthResponse: { type: 'object', properties: { user: ref('User'), token: { type: 'string' } } },
        Todo: {
          type: 'object',
          properties: {
            id: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' }, completed: { type: 'boolean' },
            priority: { type: 'string', enum: ['low', 'medium', 'high'] }, dueDate: { type: 'string', format: 'date-time', nullable: true },
            tags: { type: 'array', items: { type: 'string' } }, createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        TodoInput: {
          type: 'object', required: ['title'],
          properties: {
            title: { type: 'string', maxLength: 200, example: 'Buy milk' }, description: { type: 'string', maxLength: 2000 },
            completed: { type: 'boolean', default: false }, priority: { type: 'string', enum: ['low', 'medium', 'high'], default: 'medium' },
            dueDate: { type: 'string', format: 'date-time', nullable: true, example: '2030-01-31T09:00:00Z' },
            tags: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 30 } },
          },
        },
        TodoUpdate: { type: 'object', minProperties: 1, description: 'Any subset of the TodoInput fields', properties: {} },
        TodoPage: { type: 'object', properties: { items: { type: 'array', items: ref('Todo') }, page: { type: 'integer' }, limit: { type: 'integer' }, total: { type: 'integer' }, totalPages: { type: 'integer' } } },
        Stats: { type: 'object', properties: { total: { type: 'integer' }, completed: { type: 'integer' }, pending: { type: 'integer' }, overdue: { type: 'integer' } } },
      },
    },
    paths: {
      '/api/auth/register': { post: { tags: ['Auth'], summary: 'Create an account',
        requestBody: { required: true, content: json({ type: 'object', required: ['name', 'email', 'password'], properties: { name: { type: 'string', example: 'Ada' }, email: { type: 'string', example: 'ada@example.com' }, password: { type: 'string', minLength: 8, example: 'correct-horse' } } }) },
        responses: { 201: { description: 'Created', content: json(ref('AuthResponse')) }, 400: err('Validation failed'), 409: err('Email already registered') } } },
      '/api/auth/login': { post: { tags: ['Auth'], summary: 'Log in and get a JWT',
        requestBody: { required: true, content: json({ type: 'object', required: ['email', 'password'], properties: { email: { type: 'string' }, password: { type: 'string' } } }) },
        responses: { 200: { description: 'OK', content: json(ref('AuthResponse')) }, 400: err('Validation failed'), 401: err('Invalid credentials') } } },
      '/api/auth/me': { get: { tags: ['Auth'], summary: 'Current user', security: secured,
        responses: { 200: { description: 'OK', content: json({ type: 'object', properties: { user: ref('User') } }) }, 401: err('Unauthorized') } } },
      '/api/todos': {
        get: { tags: ['Todos'], summary: 'List todos (filter, search, sort, paginate)', security: secured,
          parameters: [
            { name: 'completed', in: 'query', schema: { type: 'boolean' } },
            { name: 'priority', in: 'query', schema: { type: 'string', enum: ['low', 'medium', 'high'] } },
            { name: 'tag', in: 'query', schema: { type: 'string' } },
            { name: 'q', in: 'query', schema: { type: 'string' }, description: 'Search in title and description' },
            { name: 'sortBy', in: 'query', schema: { type: 'string', enum: ['createdAt', 'updatedAt', 'dueDate', 'title'], default: 'createdAt' } },
            { name: 'order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' } },
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
          ],
          responses: { 200: { description: 'OK', content: json(ref('TodoPage')) }, 400: err('Validation failed'), 401: err('Unauthorized') } },
        post: { tags: ['Todos'], summary: 'Create a todo', security: secured,
          requestBody: { required: true, content: json(ref('TodoInput')) },
          responses: { 201: { description: 'Created', content: json(ref('Todo')) }, 400: err('Validation failed'), 401: err('Unauthorized') } },
      },
      '/api/todos/stats': { get: { tags: ['Todos'], summary: 'Counts: total, completed, pending, overdue', security: secured,
        responses: { 200: { description: 'OK', content: json(ref('Stats')) }, 401: err('Unauthorized') } } },
      '/api/todos/{id}': {
        get: { tags: ['Todos'], summary: 'Get one todo', security: secured, parameters: [idParam],
          responses: { 200: { description: 'OK', content: json(ref('Todo')) }, 401: err('Unauthorized'), 404: err('Not found') } },
        patch: { tags: ['Todos'], summary: 'Update fields of a todo', security: secured, parameters: [idParam],
          requestBody: { required: true, content: json(ref('TodoUpdate')) },
          responses: { 200: { description: 'OK', content: json(ref('Todo')) }, 400: err('Validation failed'), 401: err('Unauthorized'), 404: err('Not found') } },
        delete: { tags: ['Todos'], summary: 'Delete a todo', security: secured, parameters: [idParam],
          responses: { 204: { description: 'Deleted' }, 401: err('Unauthorized'), 404: err('Not found') } },
      },
      '/health': { get: { summary: 'Health check', responses: { 200: { description: 'OK' } } } },
    },
  };
  spec.components.schemas.TodoUpdate.properties = spec.components.schemas.TodoInput.properties;
  return spec;
}

module.exports = { buildSpec };
