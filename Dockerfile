FROM node:16-alpine

WORKDIR /app
COPY package.json tsconfig.json ./
RUN npm install
COPY src ./src
COPY tests ./tests
RUN npm run build

ENV PORT=8080
EXPOSE 8080
CMD ["npm", "start"]
