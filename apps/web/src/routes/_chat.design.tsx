import { createFileRoute } from "@tanstack/react-router";

import { readDesignSearch } from "../components/design/designWorkspaceRoute";
import { DesignWorkspace } from "../components/design/DesignWorkspace";

export const Route = createFileRoute("/_chat/design")({
  validateSearch: readDesignSearch,
  component: DesignWorkspace,
});
