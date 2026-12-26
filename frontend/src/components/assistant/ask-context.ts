import { createContext, useContext } from "react";

/** Opens the assistant panel and says something in it. From anywhere inside the shell. */
export const AskContext = createContext<(text: string) => void>(() => {});
export const useAsk = () => useContext(AskContext);
