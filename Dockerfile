FROM node:18-bullseye-slim

# Install ffmpeg
RUN apt-get update && apt-get install -y ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package.json
RUN npm install --production

COPY . .

EXPOSE 3000
CMD ["node", "server.js"]
