FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ws-server.js game-engine.js ./
COPY public ./public
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
