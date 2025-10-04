const { Module } = require('../main');
const config = require('../config');
const fs = require('fs');
const path = require('path');
const ffmpeg = require('fluent-ffmpeg');
const fetch = require('node-fetch');
const crypto = require('crypto');

// Validate WhatsApp JID format
function isValidJid(jid) {
    return /^(\d{10,}@s\.whatsapp\.net|\d{5,}-\d{5,}@g\.us)$/.test(jid);
}

// Generate random filename for temp files
function getTempFile(ext) {
    const rnd = crypto.randomBytes(8).toString('hex');
    return path.join(__dirname, `temp_${rnd}.${ext}`);
}

Module({
    pattern: 'sendvoice ?(.*)',
    fromMe: config.MODE !== 'public',
    desc: 'Convert audio/mp3 and send as WhatsApp voice note (PTT) to specified JID.',
    type: 'utility',
    usage: 'sendvoice <audio-url> <jid> or reply to audio with .sendvoice <jid>'
}, async (message, match) => {
    const args = match[1] ? match[1].trim().split(/\s+/) : [];
    let audioPath, targetJid;

    // Download quoted audio or from URL
    if (message.reply_message && (message.reply_message.audio || message.reply_message.mimetype?.startsWith('audio'))) {
        audioPath = await message.reply_message.download(getTempFile('input'));
    } else if (args[0] && !args[0].includes('@')) {
        try {
            const res = await fetch(args[0]);
            if (!res.ok) throw new Error('_Failed to fetch audio from URL_');
            const temp = getTempFile('input');
            fs.writeFileSync(temp, await res.buffer());
            audioPath = temp;
        } catch (e) {
            console.error('Audio Download Error:', e);
            return message.sendReply('_Error downloading audio!_');
        }
    } else {
        return message.sendReply('_Reply to an audio or provide an audio URL!_');
    }

    // Determine target JID
    targetJid = args.find(arg => arg.includes('@')) || message.jid;
    if (!isValidJid(targetJid)) {
        await message.sendReply('_Invalid JID format! Using current chat instead._');
        targetJid = message.jid;
    }

    // Convert to OGG/Opus (WhatsApp voice note format)
    const outputPath = getTempFile('ogg');
    try {
        await new Promise((resolve, reject) => {
            ffmpeg(audioPath)
                .audioCodec('libopus')
                .format('ogg')
                .save(outputPath)
                .on('end', resolve)
                .on('error', reject);
        });

        // Send as voice note using streams
        const stream = fs.createReadStream(outputPath);
        await message.client.sendMessage(targetJid, {
            audio: { stream },
            mimetype: 'audio/ogg; codecs=opus',
            ptt: true
        }, { quoted: message.data });

        if (targetJid !== message.jid) await message.sendReply(`_Voice note sent to_\n\`${targetJid}\``);
    } catch (error) {
        console.error('FFmpeg or Send Error:', error);
        await message.sendReply('_Conversion or sending failed!_');
    } finally {
        // Clean up temp files
        if (audioPath && fs.existsSync(audioPath)) fs.unlinkSync(audioPath);
        if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
    }
});
