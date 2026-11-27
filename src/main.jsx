import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import { AuthProvider } from "./context/AuthProvider.jsx";
import "./index.css";
import { installTableHeaderTooltips } from "./lib/tableHeaderTooltips";

// Підказка з назвою колонки при наведенні на будь-яку клітинку таблиці
installTableHeaderTooltips();

ReactDOM.createRoot(document.getElementById("root")).render(
  <AuthProvider>
    <App />
  </AuthProvider>
);
