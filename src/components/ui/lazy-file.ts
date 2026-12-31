/**
 * A lazily imported file that can be asked for again after it failed to load. Plain import() can't: Turbopack
 * (the production build) keeps a failed file failed until the page is reloaded. It hears of the failure only
 * from the onerror of the script tag it adds, so that handler is ours, and another try is a new tag for the same file.
 *
 * Returns the loader. Calls made while the file is on its way share that try; a try asks twice before it rejects.
 */
export function lazyFile<T>(importFile: () => Promise<T>, pauseMs = 1000): () => Promise<T> {
  let imported: Promise<T> | undefined;
  let failed: HTMLScriptElement[] = [];
  let fail: (error: unknown) => void;
  let attempt: Promise<T> | undefined;

  function own(script: HTMLScriptElement) {
    script.onerror = () => {
      failed.push(script);
      fail(new Error("File failed to load"));
    };
  }

  function ask() {
    return new Promise<T>((resolve, reject) => {
      fail = reject;
      if (!imported) {
        const before = new Set(document.scripts);
        imported = importFile(); // adds its script tags before it returns
        for (const script of document.scripts) if (!before.has(script)) own(script);
      }
      const again = failed;
      failed = [];
      for (const old of again) {
        const script = document.createElement("script");
        script.setAttribute("src", old.getAttribute("src")!); // as written: the bundler knows the file by it
        own(script);
        old.replaceWith(script);
      }
      imported.then(resolve, (error) => {
        imported = undefined; // failed some other way (webpack's own time limit): import from scratch
        reject(error);
      });
    });
  }

  return () =>
    (attempt ??= ask()
      .catch(() => new Promise((next) => setTimeout(next, pauseMs)).then(ask))
      .catch((error) => {
        attempt = undefined;
        throw error;
      }));
}
