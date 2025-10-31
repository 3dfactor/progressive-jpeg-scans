const server = Bun.serve({
  async fetch(req) {
    const filePath = new URL(req.url).pathname;
    // If the request is for the root directory, serve the index.html file
    if (filePath === "/") {
      const file = Bun.file("./index.html");
      return new Response(file);
    }

    // Check if the request is for a .wasm file
    if (filePath.endsWith(".wasm")) {
      const file = Bun.file(`./${filePath}`); // Adjust the path to your .wasm file

      return new Response(file, {
        headers: {
          "Content-Type": "application/wasm",
        },
      });
    }

    // Serve other static files
    const file = Bun.file(`./${filePath}`);
    return new Response(file);
  },
});

console.log(`Server is running at ${server.url}`);

function printHelp() {
  console.log("Available commands:");
  console.log("  q: Quit");
  console.log("  h: Print this help");
}

printHelp();

for await (const line of console) {
  switch (line) {
    case "q":
      {
        server.stop();
        process.exit(0);
      }
      break;
    default: {
      printHelp();
    }
  }
}
