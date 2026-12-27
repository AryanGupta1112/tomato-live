FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY apps/web/package*.json apps/web/
RUN npm ci
COPY apps/web apps/web
ARG NEXT_PUBLIC_API_URL
RUN npm run build -w @tomato/web
FROM node:22-alpine
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/web/.next ./apps/web/.next
COPY --from=build /app/apps/web/package.json ./apps/web/package.json
WORKDIR /app/apps/web
USER node
CMD ["npm","start"]
