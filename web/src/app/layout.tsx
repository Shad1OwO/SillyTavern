import type { Metadata, Viewport } from 'next';
import { Noto_Sans, Noto_Sans_Mono } from 'next/font/google';
import { ToastHost } from '@/components/ToastHost';
import { PopupHost } from '@/components/PopupHost';
import './globals.css';

const notoSans = Noto_Sans({
    subsets: ['latin'],
    weight: ['400', '500', '600', '700'],
    variable: '--font-noto-sans',
    display: 'swap',
});

const notoMono = Noto_Sans_Mono({
    subsets: ['latin'],
    weight: ['400', '500', '600'],
    variable: '--font-noto-mono',
    display: 'swap',
});

export const metadata: Metadata = {
    title: 'SillyTavern UX+',
    description: 'SillyTavern 1.20.1 + UX+ Next.js frontend workspace for LLM chat, characters, World Info, JavaScript scripts, and prompt caching.',
};

export const viewport: Viewport = {
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover',
    interactiveWidget: 'resizes-content',
};

export default function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    return (
        <html lang="en" className={`${notoSans.variable} ${notoMono.variable}`}>
            <body>
                {children}
                <PopupHost />
                <ToastHost />
            </body>
        </html>
    );
}
