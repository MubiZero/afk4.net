import type { TestingLibraryMatchers } from '@testing-library/jest-dom/matchers';

// Матчеры jest-dom подключены в setup каждого пакета и работают в прогоне, но без этого объявления
// не существуют для типов: тест с `toBeInTheDocument` проходил локально и падал на сборке в CI.
// Один файл на всех: приложения подключают его через `include` своего tsconfig. Лежит здесь, а не
// в scripts/testing, потому что `@testing-library/jest-dom` стоит только в рабочих пространствах:
// из корня репозитория путь к нему не разрешается.
declare module 'bun:test' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Matchers<T> extends TestingLibraryMatchers<typeof expect.stringContaining, T> {}
  interface AsymmetricMatchers extends TestingLibraryMatchers<unknown, unknown> {}
}
