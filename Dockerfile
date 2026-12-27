FROM node:22-alpine
WORKDIR /app
COPY node-api/package*.json ./node-api/
RUN npm --prefix node-api install --omit=dev
COPY . .
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
CMD ["npm", "--prefix", "node-api", "start"]
