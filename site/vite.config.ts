import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'pet-server', // runs api/index.ts during `npm run site`, as Vercel does online
      configureServer(server) {
        server.middlewares.use('/api', async (req, res, next) => {
          try {
            const { GET } = await server.ssrLoadModule('../api/index.ts');
            const response: Response = await GET(new Request(`http://localhost${req.originalUrl}`));
            res.writeHead(response.status, Object.fromEntries(response.headers));
            res.end(await response.text());
          } catch (error) {
            next(error);
          }
        });
      },
    },
  ],
});
