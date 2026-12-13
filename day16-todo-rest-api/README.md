# Todo List REST API — Day 16 / 30

A per-user Todo REST API built with **Node.js + Express + MongoDB (Mongoose)**.

- 🔐 JWT authentication (bcrypt-hashed passwords, HS256, expiry, constant-time-ish login)
- ✅ Request validation with **Zod** (strict bodies, structured `details` in 400 errors)
- 📖 Interactive **Swagger UI** at `/api-docs` (OpenAPI 3 JSON at `/openapi.json`)
- 🔎 Filtering, text search, sorting and pagination on `GET /api/todos`
- 🛡️ Helmet headers, rate limiting, body size limit, per-user data isolation
- 🧪 Tests run without a database thanks to an in-memory store (`STORE=memory` is also a handy demo mode)

## Prerequisites

- Node.js **20.12+**
- MongoDB 6+ (or Docker for the bundled `docker-compose.yml`). Not needed with `STORE=memory`.

## Install

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day16-todo-rest-api
npm install
cp .env.example .env     # then set JWT_SECRET (>= 16 chars)
docker compose up -d     # optional: local MongoDB on :27017
```

## Run

```bash
npm start                # needs MongoDB
STORE=memory npm start   # no database, data lost on restart
npm test                 # 9 tests, no database needed
```

Open <http://localhost:3000/api-docs>, call `POST /api/auth/register`, click **Authorize** and paste the token.

### Example session

```bash
curl -s -X POST localhost:3000/api/auth/register -H 'content-type: application/json' \
  -d '{"name":"Ada","email":"ada@example.com","password":"correct-horse"}'
# {"user":{"id":"...","name":"Ada","email":"ada@example.com",...},"token":"eyJhbGciOi..."}

curl -s -X POST localhost:3000/api/todos -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"title":"Write README","priority":"high","tags":["docs"]}'
# {"id":"...","title":"Write README","completed":false,"priority":"high","dueDate":null,"tags":["docs"],...}

curl -s -X POST localhost:3000/api/todos -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"title":""}'
# {"error":"Validation failed","details":[{"field":"title","message":"Title is required"}]}
```

## Endpoints

| Method | Path | Description |
|---|---|---|
| POST | `/api/auth/register` | Create account, returns user + token |
| POST | `/api/auth/login` | Log in, returns user + token |
| GET | `/api/auth/me` | Current user |
| GET | `/api/todos` | List: `completed`, `priority`, `tag`, `q`, `sortBy` (`createdAt\|updatedAt\|dueDate\|title`), `order`, `page`, `limit` (max 100) |
| POST | `/api/todos` | Create (`title` required; `description`, `completed`, `priority`, `dueDate`, `tags` optional) |
| GET | `/api/todos/stats` | `total`, `completed`, `pending`, `overdue` |
| GET / PATCH / DELETE | `/api/todos/:id` | Read, partially update, delete |
| GET | `/health` | Health check |

## Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `JWT_SECRET` | — (required) | Signing secret, at least 16 characters |
| `MONGODB_URI` | — | Required when `STORE=mongo` |
| `STORE` | `mongo` | `mongo` or `memory` |
| `PORT` | `3000` | HTTP port |
| `JWT_EXPIRES_IN` | `1h` | Token lifetime |
| `RATE_LIMIT_MAX` | `100` | Requests per 15 min per IP on `/api` |

## Folder structure

```
day16-todo-rest-api/
├── src/
│   ├── server.js        # entry point, env loading, graceful shutdown
│   ├── app.js           # Express app, auth middleware, routes, error handler
│   ├── config.js        # env validation
│   ├── schemas.js       # Zod schemas
│   ├── openapi.js       # OpenAPI 3 spec for Swagger UI
│   └── store/
│       ├── mongo.js     # Mongoose store
│       └── memory.js    # in-memory store (tests / demo)
├── test/api.test.js
├── docker-compose.yml
├── .env.example
└── package.json
```

## License

MIT — see [../LICENSE](../LICENSE).
