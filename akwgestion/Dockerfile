# Image de production d'AKW Gestion, en trois étapes :
# - build : toutes les dépendances, puis pnpm build (dist/) ;
# - prod-deps : les seules dépendances de production ;
# - image finale : Node.js, dist/ (serveur et commandes d'exploitation :
#   migrate.js, authorize-activation.js, check-gmail.js), les migrations
#   SQL de drizzle/ et ces dépendances ; ni pnpm, ni npm, ni
#   corepack, ni outil de développement ; utilisateur node, pas root.
# Vérifiée par le job "Image de production" du contrôle GitHub.

FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.18.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM base AS build
RUN CI=1 pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM base AS prod-deps
RUN CI=1 pnpm install --prod --frozen-lockfile

FROM node:22-bookworm-slim
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
ENV NODE_ENV=production
ENV PORT=3000
WORKDIR /app
COPY --chown=root:root package.json ./
COPY --from=prod-deps --chown=root:root /app/node_modules ./node_modules
COPY --from=build --chown=root:root /app/dist ./dist
# Migrations SQL et journal, lus par node dist/migrate.js.
COPY --from=build --chown=root:root /app/drizzle/meta ./drizzle/meta
COPY --from=build --chown=root:root /app/drizzle/*.sql ./drizzle/
USER node
EXPOSE 3000
CMD ["node", "dist/index.js"]
