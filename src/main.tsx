import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "@fontsource-variable/plus-jakarta-sans/wght.css";
import "./index.css";
import { ouvirVersaoNova } from "./lib/recarregarVersao";

// Deploy novo com o app aberto: recarrega uma vez em vez de quebrar a tela
ouvirVersaoNova();

createRoot(document.getElementById("root")!).render(<App />);
