import logo from "@/assets/copilot-logo.svg";
/** Official Microsoft Copilot mark. */
export function CopilotLogo({ className = "size-8" }: { className?: string }) {
  return <img src={logo} alt="Copilot" className={`${className} object-contain`} />;
}
