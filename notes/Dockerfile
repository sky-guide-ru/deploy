# Заметки: Node без зависимостей, база SQLite (встроенная в Node) — файл в /data (том ./data/notes на сервере)
FROM node:24-alpine
ENV NODE_ENV=production PORT=3100 DATA_DIR=/data NODE_NO_WARNINGS=1
WORKDIR /app
COPY server.js ./
COPY public ./public
# Стартует от root только чтобы отдать папку тома пользователю node, затем сам сбрасывает права (server.js)
RUN mkdir -p /data && chown node:node /data
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1:3100/healthz || exit 1
CMD ["node", "server.js"]
