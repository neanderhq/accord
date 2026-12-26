import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// "1 page", "2 pages".
export function counted(count: number, noun: string) { return `${count} ${noun}${count === 1 ? "" : "s"}`; }
