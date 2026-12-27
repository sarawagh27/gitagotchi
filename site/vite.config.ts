import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'pet-server', // runs api/index.ts during `npm run site`, as Vercel does online
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (/^\/@[a-z\d-]+$/i.test(req.url ?? '')) req.url = '/'; // shared links, like /@octocat
          next();
        });
        server.middlewares.use('/api', async (req, res, next) => {
          try {
            const { GET } = await server.ssrLoadModule('../api/index.ts');
            const response: Response = await GET(new Request(`http://localhost${req.originalUrl}`));
            res.writeHead(response.status, Object.fromEntries(response.headers));
            res.end(Buffer.from(await response.arrayBuffer()));
          } catch (error) {
            next(error);
          }
        });
      },
    },
  ],
});
