// !donate: shows the owner's real crypto addresses so players can support the bot.
// Donations are voluntary and give nothing in the bot (no coins, packs or prizes).
import { PREFIX as P } from './config.js';
import { COLORS, makeEmbed } from './util.js';

// [label, address]. Each address is shown in its own code block so it's easy to copy on mobile.
const ADDRESSES = [
  ['BTC (Bitcoin)', 'bc1qkle54akaa5vm3prx2nh0j5p742640en9fgsu2j'],
  ['ETH (Ethereum)', '0xC8D392de05B5427050fccc36B0a9EeB75E47abC5'],
  ['USDT (ERC-20 / BEP-20)', '0xC8D392de05B5427050fccc36B0a9EeB75E47abC5'],
  ['BNB (BNB Smart Chain)', '0xC8D392de05B5427050fccc36B0a9EeB75E47abC5'],
  ['USDC', '0x7C91bd0A34FA052837e5EF6531F1923adD3933d3'],
  ['DAI', '0x7C91bd0A34FA052837e5EF6531F1923adD3933d3'],
  ['SOL (Solana)', '35wEswJ4hikU2VTXkvauxqLTZs5sJv5CfUicB22jYGxE'],
  ['LTC (Litecoin)', 'LfC4vMPNikgAxNt9Fb3wrZt2mcSEyKyPqG'],
  ['XRP', 'rfdcBnJ3eRwWRjLkxGhN9T4ySfSjPSTrV9'],
  ['TRX (Tron)', 'TLhLteSX92wWT4biKmUTxdwsLmsdgNNkbT'],
  ['TON', 'UQCA60HpAU2McdC-hUwUazCF2v9OPfeyua0FYSdOOvVOtVGg'],
  ['DOGE (Dogecoin)', 'D9XtumjR5YsHnPadgcPLCY2FHF4nMkNv1j'],
];

export const donateCommand = {
  name: 'donate', aliases: ['support', 'tip'], category: 'info',
  usage: 'donate', description: 'Support the bot with real crypto',
  details: `\`${P}donate\` shows the addresses you can send real crypto to if you want to support the bot. Donations are optional and don't give anything in the bot.`,
  async run(ctx) {
    const embed = makeEmbed({
      user: ctx.user,
      color: COLORS.info,
      title: '💖 Support the bot',
      description: [
        'Enjoying the bot? You can support it by sending **real crypto** to any address below.',
        '',
        ...ADDRESSES.map(([label, addr]) => `**${label}**\n\`\`\`${addr}\`\`\``),
      ].join('\n'),
      footer: 'Send each coin only on its own network. Donations are optional, can\'t be refunded, and don\'t give anything in the bot.',
    });
    return ctx.reply({ embeds: [embed] });
  },
};
