import { createTranslator } from "next-intl";
import messages from "@/messages/en";

/** For code outside React (map layers, exports, the label maps): the same messages `useTranslations` reads. */
export const tr = createTranslator({ locale: "en", messages });
