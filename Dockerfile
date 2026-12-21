FROM node:26-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && mkdir /data && chown node:node /data
COPY --chown=node:node *.js ./
COPY --chown=node:node public ./public
COPY --chown=node:node data ./data
USER node
ENV DB=/data/twiggy.sqlite PORT=3000
EXPOSE 3000
CMD ["node","server.js"]
