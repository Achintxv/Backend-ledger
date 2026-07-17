require('dotenv').config();
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    type: 'OAuth2',
    user: process.env.EMAIL_USER,
    clientId: process.env.CLIENT_ID,
    clientSecret: process.env.CLIENT_SECRET,
    refreshToken: process.env.REFRESH_TOKEN,
  },
});

// Verify the connection configuration
transporter.verify((error, success) => {
  if (error) {
    console.error('Error connecting to email server:', error);
  } else {
    console.log('Email server is ready to send messages');
  }
});


// Function to send email
const sendEmail = async (to, subject, text, html) => {
  try {
    const info = await transporter.sendMail({
      from: `"Backend Ledger" <${process.env.EMAIL_USER}>`, // sender address
      to, // list of receivers
      subject, // Subject line
      text, // plain text body
      html, // html body
    });

    console.log('Message sent: %s', info.messageId);
    console.log('Preview URL: %s', nodemailer.getTestMessageUrl(info));
  } catch (error) {
    console.error('Error sending email:', error);
  }
};


async function sendRegistrationEmail(userEmail, name){
    const subject = 'Welcome to Backend Ledger!';
    const text = `Hello ${name}, \n\nThank you for registering at Backend Ledger, We're excited to have you on board!\n\nBest Regards,\nThe Backend Ledger Team`;
    const html = `<p>Hello ${name},</p> <p>Thank you for registering at Backend Ledger, We're excited to have you on board!</p><p>Best Regards,\nThe Backend Ledger Team</p>`;
    await sendEmail(userEmail, subject, text, html);
}

async function sendTransacationEmail(userEmail, name, amount, toAccount){
    const subject = 'Transaction Successful!';
    const text = `Hello ${name}, \n\nYour transaction of amount ${amount} to ${toAccount} has been done successfully!\n\nThank you,\nThe Backend Ledger Team`;
    const html = `<p>Hello ${name},</p> <p>Your transaction of amount ${amount} to ${toAccount} has been done successfully!</p><p>Thank you,\nThe Backend Ledger Team</p>`;
    await sendEmail(userEmail, subject, text, html);
}

async function sendTransacationFailureEmail(userEmail, name, amount, toAccount){
    const subject = 'Transaction failed';
    const text = `Hello ${name}, \n\nYour recent transaction of amount ${amount} to ${toAccount} has been failed. Please try again\nThe Backend Ledger Team`;
    const html = `<p>Hello ${name},</p> <p>Your recent transaction of amount ${amount} to ${fromAccount} has been failed. Please try again</p><p>The Backend Ledger Team</p>`;
    await sendEmail(userEmail, subject, text, html);
}

module.exports = {
    sendRegistrationEmail,
    sendTransacationEmail,
    sendTransacationFailureEmail
};