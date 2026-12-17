FROM docker.io/library/node:24-alpine
LABEL org.opencontainers.image.source="https://github.com/piccolecose/runner-dashboard" \
      org.opencontainers.image.description="Shows every self-hosted GitHub Actions runner you administer and what each one is doing." \
      org.opencontainers.image.licenses="Apache-2.0"
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0
COPY package.json pnpm-lock.yaml ./
RUN apk add --no-cache tzdata && npm install --global pnpm@10.33.4 && pnpm install --prod --frozen-lockfile && npm uninstall --global pnpm
COPY src ./src
COPY public ./public
USER node
EXPOSE 8080
CMD ["node", "src/main.ts"]
