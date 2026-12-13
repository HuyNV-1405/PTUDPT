# Stage 1: Build dependencies, Prisma Client, and TypeScript output
FROM node:20-alpine AS builder

WORKDIR /app

RUN apk add --no-cache openssl

COPY package*.json ./
COPY prisma ./prisma/

RUN npm ci

COPY . .

RUN npx prisma generate
RUN npm run build

# Stage 2: Slim production runtime
FROM node:20-alpine AS runner

WORKDIR /app

# OpenSSL is required by Prisma query engine on Alpine; curl supports healthchecks
RUN apk add --no-cache openssl curl

ENV NODE_ENV=production

COPY package*.json ./
COPY prisma ./prisma/

RUN npm ci --omit=dev

# Copy generated Prisma Client & query engine and compiled JS from builder stage
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma/client ./node_modules/@prisma/client
COPY --from=builder /app/dist ./dist

EXPOSE 5000

CMD ["node", "dist/src/server.js"]
