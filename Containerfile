FROM docker.io/library/node:24-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0
COPY package.json pnpm-lock.yaml ./
RUN npm install --global pnpm@10.33.4 && pnpm install --prod --frozen-lockfile && npm uninstall --global pnpm
COPY src ./src
COPY public ./public
USER node
EXPOSE 8080
CMD ["node", "src/main.ts"]
