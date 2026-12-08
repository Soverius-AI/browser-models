// AG-UI takes zod as a peer since 1.0.5. CopilotKit brings zod 3 and this workspace uses zod 4,
// so pnpm would install AG-UI once for each, and our agent would not be an `AbstractAgent` to
// CopilotKit. With zod as a dependency of AG-UI, as it was before 1.0.5, there is one copy.
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name?.startsWith('@ag-ui/') && pkg.peerDependencies?.zod) {
        pkg.dependencies = {
          ...pkg.dependencies,
          zod: pkg.peerDependencies.zod,
        };
        delete pkg.peerDependencies.zod;
      }
      return pkg;
    },
  },
};
