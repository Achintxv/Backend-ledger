const mongoose = require("mongoose")

function connectToDB(){
    mongoose.connect(process.env.MONGO_URI)
    .then(()=>{
        console.log("Server is connected to db")
    })
    .catch(err=>{
        console.log(err, "Error connecting to db")
        process.exit(1)
    })
}

module.exports = connectToDB